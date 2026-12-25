/**
 * Settlement gate: real transfers through the real worker, including crashes.
 * Run one scenario by name, or all of the quick ones with no argument.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { encodeFunctionData, erc20Abi, hexToBytes, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { allocate, invoiceId, openCollection } from "@veltrin/chains/collection";
import { sendPayingGasInUsdc } from "@veltrin/chains/gasless";
import { forwardFee, isAttested, waitForMessage } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { payCollection } from "@veltrin/chains/payment";
import { arg, invoke, prepare } from "@veltrin/chains/stellar";
import { payoutArg, toCctpUnits, toStellarUnits, vaultRead } from "@veltrin/chains/vault";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { DEFAULT_INBOUND_SPEED, FINALITY, type Speed } from "@veltrin/domain/finality";
import { connect, migrate } from "@veltrin/store/database";
import { LOCAL_DATABASE_URL } from "@veltrin/store/database";
import { find, history, register } from "@veltrin/store/transfers";
import { record } from "./lib/evidence.ts";
import { startWorker, waitForState } from "./lib/worker.ts";

const OUTGOING = 1_0000000n;
const TOP_UP = 5_0000000n;
const INCOMING = 500_000n;
/** A payment plus the gas allowance the paymaster sets aside. */
const PAYER_FLOOR = 1_500_000n;
const PAYER_REFILL = 3_000_000n;
const QUICK_MS = 6 * 60_000;
const STANDARD_MS = 45 * 60_000;
const OUTAGE_MS = 20_000;

const databaseUrl = process.env.DATABASE_URL ?? LOCAL_DATABASE_URL;
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("STRANGER_SECRET"));
const vault = requireEnv("VAULT_ID");
const baseKey = requireEnv("BASE_SECRET") as Hex;
const basePayer = privateKeyToAccount(baseKey).address;
/** Not the relayer, so gas never blurs what the payee received. */
const payeeKey = keccak256(baseKey);
const payee = privateKeyToAccount(payeeKey).address;

const sql = connect(databaseUrl);
await migrate(sql);

const vaultCash = () => vaultRead<bigint>(owner, vault, "cash");

async function ensureCash(needed: bigint) {
  if ((await vaultCash()) >= needed) return;
  const topUp = await invoke(owner, {
    contract: STELLAR.usdc,
    method: "transfer",
    args: [arg.address(owner.publicKey()), arg.address(vault), arg.i128(TOP_UP)],
  });
  assert(topUp.status === "SUCCESS", `${topUp.hash} failed`);
}

/** Sends what earlier runs paid out back to the paying account. */
async function ensurePayerFunds() {
  const held = await baseUsdcBalance(basePayer);
  console.error(`Base payer holds ${held}`);
  if (held >= PAYER_FLOOR) return;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [basePayer, PAYER_REFILL] });
  await sendPayingGasInUsdc(payeeKey, [{ to: BASE_SEPOLIA.usdc, data }]);
}

/** Saves the signed burn before sending it, the same order the app uses. */
async function payOut({ forward, send = true }: { forward: boolean; send?: boolean }) {
  const maxFee = forward
    ? await forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, FINALITY.standard.threshold)
    : 0n;
  const burn = await prepare(owner, {
    contract: vault,
    method: "pay_out",
    args: [payoutArg({ amount: OUTGOING, maxFee: toStellarUnits(maxFee), domain: BASE_SEPOLIA.domain, recipient: payee, forward })],
  });
  const transfer = await register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: STELLAR.domain,
    destinationDomain: BASE_SEPOLIA.domain,
    sourceTx: burn.hash,
    sourceValidUntil: burn.validUntil,
    vault,
    recipient: payee,
    invoice: null,
    amount: toCctpUnits(OUTGOING),
  });
  if (send) await burn.send();
  return transfer.id;
}

async function receive(speed: Speed) {
  await ensurePayerFunds();
  const invoice = invoiceId(`settlement-${speed}-${Date.now()}`);
  const { address } = await openCollection(owner, vault, invoice);
  const sourceTx = await payCollection(baseKey, INCOMING, address, speed);
  const transfer = await register(sql, {
    direction: "in",
    speed,
    sourceDomain: BASE_SEPOLIA.domain,
    destinationDomain: STELLAR.domain,
    sourceTx,
    sourceValidUntil: null,
    vault,
    recipient: address,
    invoice,
    amount: null,
  });
  return { id: transfer.id, invoice, sourceTx };
}

async function report(scenario: string, id: string, checks: Record<string, unknown>) {
  const { sourceTx, destinationTx, allocationTx, allocation, amount, delivered, state, speed } = (await find(sql, id))!;
  const events = await history(sql, id);
  const start = events[0]!.at.getTime();
  await record(
    scenario,
    {
      unit: "USDC, six decimals",
      state,
      speed,
      burn: sourceTx,
      mint: destinationTx,
      allocation: allocationTx,
      burned: amount,
      delivered,
      ...(allocation && { splitStellarUnits: allocation }),
      ...checks,
      timeline: events.map(({ to, at, detail }) => ({ state: to, atMs: at.getTime() - start, ...detail })),
    },
    "settlement",
  );
}

/** Proves from balances alone that one burn left the vault and one mint arrived. */
async function trackMoney() {
  await ensureCash(OUTGOING);
  const [cash, held] = await Promise.all([vaultCash(), baseUsdcBalance(payee)]);
  return async (id: string) => {
    const { amount, delivered } = (await find(sql, id))!;
    const left = toCctpUnits(cash - (await vaultCash()));
    const arrived = (await baseUsdcBalance(payee)) - held;
    assert(left === amount, `the vault paid ${left}, expected ${amount}`);
    assert(arrived === delivered, `the payee received ${arrived}, expected ${delivered}`);
    return { vaultPaid: left, payeeReceived: arrived };
  };
}

const scenarios = {
  async "out-two-workers"() {
    const money = await trackMoney();
    const workers = [startWorker(databaseUrl), startWorker(databaseUrl)];
    try {
      const id = await payOut({ forward: true });
      await waitForState(sql, id, ["RECONCILED"], QUICK_MS);
      await report("out-two-workers", id, await money(id));
    } finally {
      await Promise.all(workers.map((worker) => worker.stop()));
    }
  },

  async "out-crash-after-burn"() {
    const money = await trackMoney();
    const first = startWorker(databaseUrl);
    const id = await payOut({ forward: true });
    await waitForState(sql, id, ["ATTESTATION_PENDING"], QUICK_MS);
    await first.crash();
    await sleep(OUTAGE_MS);
    const second = startWorker(databaseUrl);
    try {
      await waitForState(sql, id, ["RECONCILED"], QUICK_MS);
      await report("out-crash-after-burn", id, { workerDownMs: OUTAGE_MS, ...(await money(id)) });
    } finally {
      await second.stop();
    }
  },

  async "out-own-relay-crash"() {
    const money = await trackMoney();
    const first = startWorker(databaseUrl);
    const id = await payOut({ forward: false });
    await waitForState(sql, id, ["DESTINATION_SUBMITTING"], QUICK_MS);
    await first.crash();
    const second = startWorker(databaseUrl);
    try {
      await waitForState(sql, id, ["RECONCILED"], QUICK_MS);
      await report("out-own-relay-crash", id, await money(id));
    } finally {
      await second.stop();
    }
  },

  async "out-never-sent"() {
    await ensureCash(OUTGOING);
    const cash = await vaultCash();
    const worker = startWorker(databaseUrl);
    try {
      const id = await payOut({ forward: true, send: false });
      await waitForState(sql, id, ["SOURCE_REJECTED"], QUICK_MS);
      assert((await vaultCash()) === cash, "the vault's cash changed");
      await report("out-never-sent", id, { vaultPaid: 0n });
    } finally {
      await worker.stop();
    }
  },

  async "in-settled-by-others"() {
    const { id, invoice, sourceTx } = await receive(DEFAULT_INBOUND_SPEED);
    const { message, attestation } = await waitForMessage(BASE_SEPOLIA.domain, sourceTx, QUICK_MS, isAttested);
    const mint = await invoke(stranger, {
      contract: STELLAR.forwarder,
      method: "mint_and_forward",
      args: [arg.bytes(hexToBytes(message)), arg.bytes(hexToBytes(attestation))],
    });
    const allocated = await allocate(stranger, vault, invoice);
    const worker = startWorker(databaseUrl);
    try {
      const settled = await waitForState(sql, id, ["RECONCILED"], QUICK_MS);
      assert(settled.destinationTx === mint.hash, "the worker credited a different mint");
      assert(settled.allocationTx === allocated.receipt.hash, "the worker credited a different allocation");
      await report("in-settled-by-others", id, { settledBy: stranger.publicKey() });
    } finally {
      await worker.stop();
    }
  },

  async "in-crash-twice"() {
    const workers = [startWorker(databaseUrl)];
    const { id } = await receive(DEFAULT_INBOUND_SPEED);
    for (const state of ["DESTINATION_SUBMITTING", "ALLOCATING"] as const) {
      await waitForState(sql, id, [state], QUICK_MS);
      await workers.at(-1)!.crash();
      workers.push(startWorker(databaseUrl));
    }
    await waitForState(sql, id, ["RECONCILED"], QUICK_MS);
    await workers.at(-1)!.stop();
    await report("in-crash-twice", id, { crashes: 2 });
  },

  "in-fast": () => receiveThroughWorker("fast", QUICK_MS),
  "in-standard": () => receiveThroughWorker("standard", STANDARD_MS),
};

async function receiveThroughWorker(speed: Speed, timeoutMs: number) {
  const worker = startWorker(databaseUrl);
  try {
    const { id } = await receive(speed);
    await waitForState(sql, id, ["RECONCILED"], timeoutMs);
    await report(`in-${speed}`, id, {});
  } finally {
    await worker.stop();
  }
}

type Scenario = keyof typeof scenarios;
const isScenario = (name: string): name is Scenario => Object.hasOwn(scenarios, name);

const requested = process.argv.slice(2);
assert(requested.every(isScenario), `scenarios: ${Object.keys(scenarios).join(", ")}`);
const names = requested.length > 0 ? requested : Object.keys(scenarios).filter((name) => name !== "in-standard");
for (const name of names) {
  console.error(`--- ${name}`);
  await scenarios[name as Scenario]();
}
await sql.end();
