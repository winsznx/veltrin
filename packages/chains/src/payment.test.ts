import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TransactionReceiptNotFoundError,
  createPublicClient,
  custom,
  decodeEventLog,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  isHex,
  parseAbi,
  toHex,
  type Hex,
  type Log,
} from "viem";
import saved from "../test/fixtures/g04-fast-burn-receipt.json" with { type: "json" };
import { contractBytes } from "./cctp.ts";
import { burnsBetween, readCollectionBurn, type BurnReader, type LogReader } from "./payment.ts";
import { EVM_CHAINS } from "./registry.ts";

const BASE = EVM_CHAINS["base-sepolia"];
/** The collection the G0.4 burn paid, from evidence/gate-zero/G0.4-fast.json. */
const COLLECTION = "CARNUQQ5QCHQWAJY26NL3OB2RI7SGCZX6J437CAFSKYB6474JIQQMVPJ";
const OTHER_COLLECTION = "CA3TGWHV7TCQH7REAEZBKMGPWO2WESTZK55M25WGCQUYI2BBIXF7FUGA";
const TX = hex(saved.transactionHash);

const depositForBurn = parseAbi([
  "event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)",
]);

function hex(value: string): Hex {
  assert.ok(isHex(value), `${value} is not hex`);
  return value;
}

function topicsOf(values: Hex[]): [Hex, ...Hex[]] | [] {
  const [first, ...rest] = values;
  return first === undefined ? [] : [first, ...rest];
}

type MinedLog = Log<bigint, number, false>;

/** The receipt Base served for the G0.4 burn, as viem returns one. */
const LOGS: MinedLog[] = saved.logs.map((log) => ({
  address: getAddress(log.address),
  topics: topicsOf(log.topics.map(hex)),
  data: hex(log.data),
  logIndex: log.logIndex,
  blockHash: hex(saved.blockHash),
  blockNumber: BigInt(saved.blockNumber),
  transactionHash: TX,
  transactionIndex: saved.transactionIndex,
  removed: false,
}));

const isBurnLog = (log: MinedLog) => getAddress(log.address) === getAddress(BASE.messenger) && log.topics[0] === encodeEventTopics({ abi: depositForBurn })[0];

const reader = (logs: MinedLog[], status: "success" | "reverted" = "success"): BurnReader => ({
  getTransactionReceipt: async () => ({ status, logs }),
});

type BurnArgs = ReturnType<typeof decodeEventLog<typeof depositForBurn>>["args"];

/** The real receipt with its burn's event rewritten, as a burn made with other arguments would log it. */
function withBurn(change: (args: BurnArgs) => BurnArgs, data?: Hex): MinedLog[] {
  return LOGS.map((log) => {
    if (!isBurnLog(log)) return log;
    const args = change(decodeEventLog({ abi: depositForBurn, data: log.data, topics: topicsOf([...log.topics]) }).args);
    return {
      ...log,
      topics: topicsOf(encodeEventTopics({ abi: depositForBurn, args }).filter((topic) => typeof topic === "string")),
      data:
        data ??
        encodeAbiParameters(
          [{ type: "uint256" }, { type: "bytes32" }, { type: "uint32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "bytes" }],
          [args.amount, args.mintRecipient, args.destinationDomain, args.destinationTokenMessenger, args.destinationCaller, args.maxFee, args.hookData],
        ),
    };
  });
}

test("the saved G0.4 burn reads as a fast payment of 1 USDC into its collection", async () => {
  // #when the real receipt is read for the collection it paid
  const reading = await readCollectionBurn(TX, COLLECTION, BASE, reader(LOGS));

  // #then it is the burn, with its amount, speed and payer
  assert.deepEqual(reading, { status: "burned", amount: 1_000_000n, speed: "fast", depositor: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7" });
});

test("a burn from a chain Circle offers no Fast Transfer from reads as standard whatever it asked for", async () => {
  // #given the real burn, on a chain without Fast Transfer
  const reading = await readCollectionBurn(TX, COLLECTION, { ...BASE, offersFast: false }, reader(LOGS));

  // #then it went the standard way
  assert.equal(reading.status === "burned" ? reading.speed : null, "standard");
});

test("a burn whose hook names another collection doesn't pay this one", async () => {
  // #when the real receipt is read for a different collection
  const reading = await readCollectionBurn(TX, OTHER_COLLECTION, BASE, reader(LOGS));

  // #then it isn't a payment of that collection
  assert.deepEqual(reading, { status: "not_a_payment" });
});

test("a burn minted to someone other than the forwarder isn't a payment", async () => {
  // #given the burn with the forwarder swapped for another Stellar contract as the mint recipient
  const logs = withBurn((args) => ({ ...args, mintRecipient: contractBytes(OTHER_COLLECTION) }));

  // #then the collection would never receive it
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, reader(logs)), { status: "not_a_payment" });
});

test("a burn that someone other than the forwarder may relay isn't a payment", async () => {
  // #given the burn with an open destination caller
  const logs = withBurn((args) => ({ ...args, destinationCaller: hex(`0x${"00".repeat(32)}`) }));

  // #then the forwarder's hook can't be relied on to run
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, reader(logs)), { status: "not_a_payment" });
});

test("a burn of another token isn't a payment", async () => {
  // #given the same burn of a token that isn't Base's USDC
  const logs = withBurn((args) => ({ ...args, burnToken: "0x000000000000000000000000000000000000dEaD" }));

  // #then it doesn't count
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, reader(logs)), { status: "not_a_payment" });
});

test("a short burn reads as the amount it actually burned", async () => {
  // #given the burn of one unit less than the invoice asked
  const logs = withBurn((args) => ({ ...args, amount: 999_999n }));

  // #when it is read
  const reading = await readCollectionBurn(TX, COLLECTION, BASE, reader(logs));

  // #then the reading carries what left the payer, not what was asked
  assert.equal(reading.status === "burned" ? reading.amount : null, 999_999n);
});

test("a DepositForBurn event from a contract that isn't Circle's messenger isn't a payment", async () => {
  // #given the real burn event, logged by an impostor contract
  const logs = LOGS.map((log) => (isBurnLog(log) ? { ...log, address: getAddress("0x000000000000000000000000000000000000bEEF") } : log));

  // #then it doesn't count
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, reader(logs)), { status: "not_a_payment" });
});

test("a burn event whose data can't be decoded isn't a payment", async () => {
  // #given the burn event with its data cut short
  const logs = withBurn((args) => args, hex("0x1234"));

  // #then it is skipped, not trusted
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, reader(logs)), { status: "not_a_payment" });
});

test("a transaction that reverted reads as failed", async () => {
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, reader(LOGS, "reverted")), { status: "failed" });
});

test("a transaction the chain doesn't have yet reads as pending", async () => {
  // #given a chain that has no receipt for the hash
  const missing: BurnReader = {
    getTransactionReceipt: async ({ hash }) => {
      throw new TransactionReceiptNotFoundError({ hash });
    },
  };

  // #then the payer is told to wait
  assert.deepEqual(await readCollectionBurn(TX, COLLECTION, BASE, missing), { status: "pending" });
});

test("an RPC failure is thrown, never read as a missing payment", async () => {
  // #given a chain whose RPC is down
  const down: BurnReader = {
    getTransactionReceipt: async () => {
      throw new Error("fetch failed");
    },
  };

  // #then the error reaches the caller
  await assert.rejects(readCollectionBurn(TX, COLLECTION, BASE, down), /fetch failed/);
});

/** Base's messenger logs as an RPC that refuses more than `limit` blocks at once would serve them. */
function logsUpTo(limit: bigint): LogReader {
  const chain = createPublicClient({
    transport: custom({
      request: async ({ method, params }: { method: string; params: [{ fromBlock: Hex; toBlock: Hex }] }) => {
        assert.equal(method, "eth_getLogs");
        const [from, to] = [BigInt(params[0].fromBlock), BigInt(params[0].toBlock)];
        if (to - from + 1n > limit) throw new Error("block range too large");
        const served = saved.logs.filter(({ address, topics }) => getAddress(address) === getAddress(BASE.messenger) && topics[0] === encodeEventTopics({ abi: depositForBurn })[0]);
        const block = BigInt(saved.blockNumber);
        return block >= from && block <= to ? served.map((log) => ({ ...log, blockHash: saved.blockHash, blockNumber: toHex(block), transactionHash: TX, transactionIndex: "0x0", logIndex: toHex(log.logIndex), removed: false })) : [];
      },
    }, { retryCount: 0 }),
  });
  return chain;
}

test("the saved G0.4 burn is found among its block's logs, with the collection it pays", async () => {
  // #when the blocks around it are searched
  const block = BigInt(saved.blockNumber);
  const found = await burnsBetween(BASE, block - 10n, block + 10n, logsUpTo(10_000n));

  // #then it comes back as a payment of that collection
  assert.deepEqual(found, [{ tx: TX, recipient: COLLECTION, amount: 1_000_000n, speed: "fast" }]);
});

test("a range one provider refuses is read in halves", async () => {
  // #given an RPC that serves 1,400 blocks at a time
  const block = BigInt(saved.blockNumber);

  // #when 10,000 blocks are asked for
  const found = await burnsBetween(BASE, block - 5_000n, block + 4_999n, logsUpTo(1_400n));

  // #then the burn is still found, once
  assert.equal(found.length, 1);
});

test("an RPC that refuses every range fails the search instead of finding nothing", async () => {
  await assert.rejects(burnsBetween(BASE, 1n, 10_000n, logsUpTo(0n)), /too large/);
});
