import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, mock, test } from "node:test";
import { Address, Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import { decodeMessage } from "@veltrin/chains/cctp";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import type { Transfer } from "@veltrin/store/transfers";
import { pad, toHex, type Hex } from "viem";
import { evmChainPort } from "./evm.ts";
import type { Allocator, Chain, Ports } from "./ports.ts";
import { stellarChain } from "./stellar.ts";
import { step } from "./step.ts";

interface RpcLog {
  address: string;
  topics: string[];
  data: string;
}

interface EvmMint {
  message: Hex;
  receipt: { transactionHash: Hex; status: string; logs: RpcLog[] };
}

interface StellarMint {
  message: Hex;
  transaction: {
    txHash: string;
    status: string;
    latestLedger: number;
    latestLedgerCloseTime: string;
    oldestLedger: number;
    oldestLedgerCloseTime: string;
    events: { contractEventsXdr: string[][] };
  };
}

/** Real mints from the settlement evidence, recorded from the chains' own RPCs. */
const recorded = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), "utf8"));
const base = recorded<EvmMint>("base-sepolia-mint.json");
const stellar = recorded<StellarMint>("stellar-mint.json");

const BASE = EVM_CHAINS["base-sepolia"];
const PAYEE = "0xBcbf67138Ea52CDd06E80F9403dE60B512C28C96";
const COLLECTION = "CDEOSQBW53MCI3MCMX7ZVU2QQOCEI6PCYFMORMHSO5V4VIHBRA542DYQ";
const ANOTHER_CONTRACT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const ANOTHER_ADDRESS = "0x000000000000000000000000000000000000dEaD";
const ANOTHER_NONCE = pad("0x01");
/** Where a CCTP v2 message keeps the burned amount: after the 148-byte header and 68 bytes of body. */
const AMOUNT_AT = 148 + 68;

const evm = evmChainPort(BASE, `0x${"11".repeat(32)}`);
const soroban = stellarChain(Keypair.random());

afterEach(() => mock.restoreAll());

/** Answers every JSON-RPC call with `result`, after checking it is the call the parser should make. */
function answer(expectedMethod: string, result: unknown): void {
  mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit): Promise<Response> => {
    const { id, method }: { id: number; method: string } = JSON.parse(String(init?.body));
    assert.equal(method, expectedMethod);
    return Response.json({ jsonrpc: "2.0", id, result });
  });
}

const isFrom = (contract: string) => (log: RpcLog) => log.address.toLowerCase() === contract.toLowerCase();

function receiptChanging(contract: string, change: (log: RpcLog) => RpcLog): EvmMint["receipt"] {
  return { ...base.receipt, logs: base.receipt.logs.map((log) => (isFrom(contract)(log) ? change(log) : log)) };
}

function eventName(event: xdr.ContractEvent): unknown {
  const [name] = event.body.v0.topics;
  return name && scValToNative(name);
}

function withData({ ext, contractId, type, body }: xdr.ContractEvent, data: xdr.ScVal): xdr.ContractEvent {
  const v0 = new xdr.ContractEventV0({ topics: body.v0.topics, data });
  return new xdr.ContractEvent({ ext, contractId, type, body: xdr.ContractEventBody.v0(v0) });
}

function transactionChanging(
  name: string,
  change: (event: xdr.ContractEvent) => xdr.ContractEvent | undefined,
): StellarMint["transaction"] {
  const contractEventsXdr = stellar.transaction.events.contractEventsXdr.map((events) =>
    events.flatMap((encoded) => {
      const event = xdr.ContractEvent.fromXdr(encoded, "base64");
      if (eventName(event) !== name) return [encoded];
      const changed = change(event);
      return changed ? [changed.toXdr("base64")] : [];
    }),
  );
  return { ...stellar.transaction, events: { ...stellar.transaction.events, contractEventsXdr } };
}

function withAmount(message: Hex, amount: bigint): Hex {
  const at = 2 + AMOUNT_AT * 2;
  return `0x${message.slice(2, at)}${toHex(amount, { size: 32 }).slice(2)}${message.slice(at + 64)}`;
}

test("a recorded Base mint reports the address it paid and the amount", async () => {
  // #given the receipt of the worker's own mint of a 1 USDC payout
  answer("eth_getTransactionReceipt", base.receipt);
  // #when the parser reads it for that payout's message
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it reports the payee and the full amount, since the burn paid no fee
  assert.deepEqual(delivery, { tx: base.receipt.transactionHash, recipient: PAYEE, amount: 1_000_000n });
});

test("a Base mint is not taken as delivering a message it didn't carry", async () => {
  // #given the same receipt
  answer("eth_getTransactionReceipt", base.receipt);
  // #when the parser reads it for a message with another nonce
  const delivery = await evm.readDelivery(base.receipt.transactionHash, { ...decodeMessage(base.message), nonce: ANOTHER_NONCE });
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a Base transaction the node doesn't know delivered nothing", async () => {
  // #given a node with no receipt for the hash
  answer("eth_getTransactionReceipt", null);
  // #when the parser reads it
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a reverted Base transaction delivered nothing", async () => {
  // #given a receipt that reverted, which carries no logs
  answer("eth_getTransactionReceipt", { ...base.receipt, status: "0x0", logs: [] });
  // #when the parser reads it
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a Base mint log that doesn't decode is not trusted", async () => {
  // #given a receipt whose MintAndWithdraw log has no data
  answer("eth_getTransactionReceipt", receiptChanging(BASE.messenger, (log) => ({ ...log, data: "0x" })));
  // #when the parser reads it
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a MessageReceived log from a contract other than Circle's transmitter is ignored", async () => {
  // #given a receipt where the message log comes from another contract
  answer("eth_getTransactionReceipt", receiptChanging(BASE.transmitter, (log) => ({ ...log, address: ANOTHER_ADDRESS })));
  // #when the parser reads it
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a MintAndWithdraw log from a contract other than Circle's messenger is ignored", async () => {
  // #given a receipt where the mint log comes from another contract
  answer("eth_getTransactionReceipt", receiptChanging(BASE.messenger, (log) => ({ ...log, address: ANOTHER_ADDRESS })));
  // #when the parser reads it
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a Base mint of a token other than USDC is not a delivery", async () => {
  // #given a receipt whose mint names another token
  const otherToken = pad(ANOTHER_ADDRESS);
  answer("eth_getTransactionReceipt", receiptChanging(BASE.messenger, (log) => ({ ...log, topics: [...log.topics.slice(0, 2), otherToken] })));
  // #when the parser reads it
  const delivery = await evm.readDelivery(base.receipt.transactionHash, decodeMessage(base.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a recorded Stellar mint reports the collection it paid, the amount in CCTP units and where on the ledger it landed", async () => {
  // #given the worker's own mint_and_forward of a 0.5 USDC payment, less Circle's 65-unit fee
  answer("getTransaction", stellar.transaction);
  // #when the parser reads it for that payment's message
  const delivery = await soroban.readDelivery(stellar.transaction.txHash, decodeMessage(stellar.message));
  // #then it reports the invoice's collection and the seven-decimal amount in six decimals
  assert.deepEqual(delivery, { tx: stellar.transaction.txHash, recipient: COLLECTION, amount: 499_935n, position: (6_350_059n << 32n) | (20n << 12n) });
});

test("a Stellar mint is not taken as delivering a message it didn't carry", async () => {
  // #given the same transaction
  answer("getTransaction", stellar.transaction);
  // #when the parser reads it for a message with another nonce
  const delivery = await soroban.readDelivery(stellar.transaction.txHash, { ...decodeMessage(stellar.message), nonce: ANOTHER_NONCE });
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a Stellar transaction the node doesn't know delivered nothing", async () => {
  // #given a node that has never seen the hash
  const { latestLedger, latestLedgerCloseTime, oldestLedger, oldestLedgerCloseTime } = stellar.transaction;
  answer("getTransaction", { status: "NOT_FOUND", latestLedger, latestLedgerCloseTime, oldestLedger, oldestLedgerCloseTime });
  // #when the parser reads it
  const delivery = await soroban.readDelivery(stellar.transaction.txHash, decodeMessage(stellar.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a failed Stellar transaction delivered nothing", async () => {
  // #given the transaction reported as failed
  answer("getTransaction", { ...stellar.transaction, status: "FAILED" });
  // #when the parser reads it
  const delivery = await soroban.readDelivery(stellar.transaction.txHash, decodeMessage(stellar.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a Stellar message with no forward after it is not a delivery", async () => {
  // #given the transaction without the forwarder's mint_and_forward event
  answer("getTransaction", transactionChanging("mint_and_forward", () => undefined));
  // #when the parser reads it
  const delivery = await soroban.readDelivery(stellar.transaction.txHash, decodeMessage(stellar.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

test("a Stellar forward of a token other than USDC is not a delivery", async () => {
  // #given the transaction with the forward naming another token
  const otherToken = transactionChanging("mint_and_forward", (event) => {
    const { data } = event.body.v0;
    assert.equal(data.type, "scvMap");
    const entries = data.type === "scvMap" ? (data.map ?? []) : [];
    const swapped = entries.map(({ key, val }) =>
      new xdr.ScMapEntry({ key, val: scValToNative(key) === "token" ? new Address(ANOTHER_CONTRACT).toScVal() : val }),
    );
    return withData(event, xdr.ScVal.scvMap(swapped));
  });
  answer("getTransaction", otherToken);
  // #when the parser reads it
  const delivery = await soroban.readDelivery(stellar.transaction.txHash, decodeMessage(stellar.message));
  // #then it finds no delivery
  assert.equal(delivery, undefined);
});

const unused = async (): Promise<never> => assert.fail("not expected in this test");
const allocator: Allocator = { hasFunds: unused, prepare: unused, lookUp: unused, read: unused, findByInvoice: unused };

/** The worker's view of one chain, reading deliveries through the real parser. */
function portsReading(chain: Chain): Ports {
  return { chain: () => ({ ...chain, isDelivered: async () => true }), allocator, messages: async () => [], reattest: unused, relaysOutsideApp: unused };
}

function transfer(changes: Partial<Transfer>): Transfer {
  return {
    id: "t",
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: BASE.domain,
    sourceTx: "burn",
    sourceValidUntil: null,
    vault: ANOTHER_CONTRACT,
    recipient: PAYEE,
    invoice: null,
    amount: 1_000_000n,
    state: "DESTINATION_SUBMITTING",
    nonce: decodeMessage(base.message).nonce,
    message: base.message,
    attestation: "0xaa",
    destinationTx: base.receipt.transactionHash,
    delivered: null,
    deliveredPosition: null,
    allocationTx: null,
    allocation: null,
    problem: null,
    failures: 0,
    stateSince: new Date(),
    createdAt: new Date(),
    madeOutsideApp: false,
    followedAt: null,
    ...changes,
  };
}

const incoming = (changes: Partial<Transfer>): Transfer =>
  transfer({
    direction: "in",
    sourceDomain: BASE.domain,
    destinationDomain: 27,
    recipient: COLLECTION,
    invoice: new Uint8Array(32),
    amount: null,
    nonce: decodeMessage(stellar.message).nonce,
    message: stellar.message,
    destinationTx: stellar.transaction.txHash,
    ...changes,
  });

const stateAfter = async (subject: Transfer, chain: Chain): Promise<unknown> => {
  const outcome = await step(subject, portsReading(chain), Date.now());
  return "to" in outcome ? outcome.to : "waiting";
};

test("a recorded Base mint is confirmed for the payout it paid", async () => {
  // #given the Base receipt and the payout it delivered
  answer("eth_getTransactionReceipt", base.receipt);
  // #when the worker checks the delivery
  // #then it confirms it
  assert.equal(await stateAfter(transfer({}), evm), "DELIVERY_CONFIRMED");
});

test("a recorded Base mint to another address stops the payout for a person", async () => {
  // #given a payout recorded for another payee
  answer("eth_getTransactionReceipt", base.receipt);
  // #when the worker checks the delivery
  // #then it doesn't call the payout paid
  assert.equal(await stateAfter(transfer({ recipient: ANOTHER_ADDRESS }), evm), "ACTION_REQUIRED");
});

test("a recorded Base mint of another amount stops the payout for a person", async () => {
  // #given a payout whose burn was for more than the mint delivered
  answer("eth_getTransactionReceipt", base.receipt);
  // #when the worker checks the delivery
  // #then it doesn't call the payout paid
  assert.equal(await stateAfter(transfer({ message: withAmount(base.message, 2_000_000n) }), evm), "ACTION_REQUIRED");
});

test("a recorded Stellar mint is confirmed for the payment it paid", async () => {
  // #given the Stellar transaction and the incoming payment it delivered
  answer("getTransaction", stellar.transaction);
  // #when the worker checks the delivery
  // #then it confirms it
  assert.equal(await stateAfter(incoming({}), soroban), "DELIVERY_CONFIRMED");
});

test("a recorded Stellar mint to another collection stops the payment for a person", async () => {
  // #given an incoming payment recorded for another invoice's collection
  answer("getTransaction", stellar.transaction);
  // #when the worker checks the delivery
  // #then it doesn't call the invoice paid
  assert.equal(await stateAfter(incoming({ recipient: ANOTHER_CONTRACT }), soroban), "ACTION_REQUIRED");
});

test("a recorded Stellar mint of another amount stops the payment for a person", async () => {
  // #given an incoming payment whose burn was for more than the mint delivered
  answer("getTransaction", stellar.transaction);
  // #when the worker checks the delivery
  // #then it doesn't call the invoice paid
  assert.equal(await stateAfter(incoming({ message: withAmount(stellar.message, 600_000n) }), soroban), "ACTION_REQUIRED");
});
