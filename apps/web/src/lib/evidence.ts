import { evmChainByDomain } from "../../../../packages/chains/src/registry.ts";
import demoLoop from "../../../../evidence/demo/round-trip-c8738cdd856c-CAIETK7V.json" with { type: "json" };
import paymentFromCredit from "../../../../evidence/payments/payment-from-credit.json" with { type: "json" };
import creditLimit from "../../../../evidence/payments/credit-limit.json" with { type: "json" };
import payouts from "../../../../evidence/gate-zero/G0.3.json" with { type: "json" };
import incomeFast from "../../../../evidence/gate-zero/G0.4-fast.json" with { type: "json" };
import incomeStandard from "../../../../evidence/gate-zero/G0.4-standard.json" with { type: "json" };
import wAddress from "../../../../evidence/gate-zero/G0.5.json" with { type: "json" };
import retry from "../../../../evidence/gate-zero/G0.6.json" with { type: "json" };
import split from "../../../../evidence/gate-zero/G0.7.json" with { type: "json" };
import prices from "../../../../evidence/gate-zero/G0.8.json" with { type: "json" };
import inCrashTwice from "../../../../evidence/settlement/in-crash-twice.json" with { type: "json" };
import inFast from "../../../../evidence/settlement/in-fast.json" with { type: "json" };
import inSettledByOthers from "../../../../evidence/settlement/in-settled-by-others.json" with { type: "json" };
import inStandard from "../../../../evidence/settlement/in-standard.json" with { type: "json" };
import outCrashAfterBurn from "../../../../evidence/settlement/out-crash-after-burn.json" with { type: "json" };
import outNeverSent from "../../../../evidence/settlement/out-never-sent.json" with { type: "json" };
import outOwnRelayCrash from "../../../../evidence/settlement/out-own-relay-crash.json" with { type: "json" };
import outTwoWorkers from "../../../../evidence/settlement/out-two-workers.json" with { type: "json" };
import scheduled from "../../../../evidence/payments/scheduled-run.json" with { type: "json" };
import plans from "../../../../evidence/payments/three-plans.json" with { type: "json" };
import arbitrumIncomeFile from "../../../../evidence/chains/arbitrum-sepolia-income.json" with { type: "json" };
import arbitrumPayoutFile from "../../../../evidence/chains/arbitrum-sepolia-payout.json" with { type: "json" };
import ethereumPayoutFile from "../../../../evidence/chains/ethereum-sepolia-payout.json" with { type: "json" };
import latestEthereumPayout from "../../../../evidence/chains/ethereum-sepolia-payout-c8738cdd856c.json" with { type: "json" };
import amoyPayoutFile from "../../../../evidence/chains/polygon-amoy-payout-c8738cdd856c.json" with { type: "json" };
import latestPlans from "../../../../evidence/payments/three-plans-c8738cdd856c.json" with { type: "json" };
import type { FundsState, Invoice, InvoiceStatus, Plan, PlanKind, Receipt, Schedule, TransferState } from "./api.ts";
import { fromUnits } from "./format.ts";
import readings from "./readings.json" with { type: "json" };

/** A transaction recorded in the evidence, with the explorer that shows it. */
export interface RecordedTx {
  chain: string;
  hash: string;
  url: string;
}

/** Explorers for the EVM chains evidence was recorded on. The same ones the API's chain registry names. */
const EVM_EXPLORERS: Record<string, string> = {
  "Base Sepolia": "https://sepolia.basescan.org",
  "Ethereum Sepolia": "https://sepolia.etherscan.io",
  "Arbitrum Sepolia": "https://sepolia.arbiscan.io",
  "Polygon PoS Amoy": "https://amoy.polygonscan.com",
};

export function evmTx(chain: keyof typeof EVM_EXPLORERS, hash: string): RecordedTx {
  return { chain, hash, url: `${EVM_EXPLORERS[chain]}/tx/${hash}` };
}

export function recordedTx(hash: string): RecordedTx {
  return hash.startsWith("0x")
    ? { chain: "Base Sepolia", hash, url: `https://sepolia.basescan.org/tx/${hash}` }
    : { chain: "Stellar testnet", hash, url: `https://stellar.expert/explorer/testnet/tx/${hash}` };
}

interface Snapshot {
  cash: string;
  reserve: string;
  debt: string;
  credit: string;
  health: string;
}

const baseIncome = (() => {
  const found = demoLoop.incomes.find(({ chain }) => chain === "base-sepolia");
  if (!found) throw new Error("evidence/demo/round-trip has no invoice paid from Base");
  return found;
})();

/** What left Base for the invoice, fee included, as the API's receipt reports it. */
const baseIncomeSent = (() => {
  const sent = readings.receipts.find(({ id }) => id === baseIncome.transfer)?.sent;
  if (!sent) throw new Error(`receipt ${baseIncome.transfer} is not in readings.json`);
  return sent;
})();

/** The demo vault's readings around one payment from credit and one invoice paid from Base, recorded 29 Dec 2026 on the official v2.1 pool. */
export const demo = {
  recordedAt: demoLoop.recordedAt,
  before: demoLoop.before as Snapshot,
  afterCredit: demoLoop.afterCredit as Snapshot,
  afterIncome: demoLoop.afterIncome as Snapshot,
  credit: { amount: demoLoop.credit.amount, burn: recordedTx(demoLoop.credit.source), mint: recordedTx(demoLoop.credit.destination) },
  income: {
    amount: baseIncomeSent,
    transfer: baseIncome.transfer,
    burn: recordedTx(baseIncome.source),
    mint: recordedTx(baseIncome.destination),
    allocation: recordedTx(baseIncome.allocation),
    split: {
      received: fromUnits(baseIncome.split.received, 7),
      repaid: fromUnits(baseIncome.split.repaid, 7),
      reserved: fromUnits(baseIncome.split.reserved, 7),
      released: fromUnits(baseIncome.split.released, 7),
    },
  },
};

function fee(sentSixDecimals: string, receivedSevenDecimals: string): string {
  const sent = BigInt(sentSixDecimals.replace(".", "")) * 10n;
  return fromUnits(String(sent - BigInt(receivedSevenDecimals)), 7);
}

export const incomeFee = fee(baseIncomeSent, baseIncome.split.received);

/** A W address: the vault's contract address with an invoice ID in it, paid directly on Stellar. */
export const muxed = {
  address: wAddress.address,
  muxId: wAddress.muxId,
  transfer: recordedTx(wAddress.transfer.hash),
};

export const payment = {
  recordedAt: paymentFromCredit.recordedAt,
  burn: recordedTx(paymentFromCredit.burn),
  mint: recordedTx(paymentFromCredit.mint),
  refused: paymentFromCredit.refused,
  review: paymentFromCredit.review,
};

export const limit = {
  modelLimit: creditLimit.modelLimit,
  under: creditLimit.underLimit,
  over: creditLimit.overLimit,
};

interface TimelineEntry {
  state: string;
  atMs: number;
}

interface SettlementFile {
  gate: string;
  recordedAt: string;
  state: string;
  speed: string;
  burn: string;
  mint: string | null;
  allocation: string | null;
  burned: string;
  delivered: string | null;
  vaultPaid?: string;
  timeline: TimelineEntry[];
}

export interface CrashRun {
  gate: string;
  direction: "out" | "in";
  what: string;
  outcome: string;
  recordedAt: string;
  state: string;
  /** What actually left the source chain: for a payment, what the vault paid. */
  left: string;
  delivered: string | null;
  seconds: number;
  /** Null when the burn never reached the ledger, so no explorer has it. */
  burn: RecordedTx | null;
  mint: RecordedTx | null;
  allocation: RecordedTx | null;
}

function run(file: SettlementFile, direction: CrashRun["direction"], what: string, outcome: string): CrashRun {
  const last = file.timeline.at(-1);
  return {
    gate: file.gate,
    direction,
    what,
    outcome,
    recordedAt: file.recordedAt,
    state: file.state,
    left: fromUnits(direction === "out" ? (file.vaultPaid ?? file.burned) : file.burned, 6),
    delivered: file.delivered === null ? null : fromUnits(file.delivered, 6),
    seconds: last ? last.atMs / 1000 : 0,
    burn: file.state === "SOURCE_REJECTED" ? null : recordedTx(file.burn),
    mint: file.mint ? recordedTx(file.mint) : null,
    allocation: file.allocation ? recordedTx(file.allocation) : null,
  };
}

/** Each run killed or raced the worker on testnet and recorded where every unit ended up. */
export const crashes: CrashRun[] = [
  run(outCrashAfterBurn as SettlementFile, "out", "Worker killed for 20 s right after the burn", "Paid once"),
  run(outOwnRelayCrash as SettlementFile, "out", "Worker killed while delivering the mint itself", "Retried, paid once"),
  run(outTwoWorkers as SettlementFile, "out", "Two workers raced on one payment", "Paid once"),
  run(outNeverSent as SettlementFile, "out", "Burn signed but never landed", "Nothing left the vault"),
  run(inCrashTwice as SettlementFile, "in", "Worker killed twice during an income", "Split once"),
  run(inSettledByOthers as SettlementFile, "in", "Someone else delivered the mint first", "Split once"),
];

export const baselines: CrashRun[] = [
  run(inFast as SettlementFile, "in", "Income, fast transfer", "Split once"),
  run(inStandard as SettlementFile, "in", "Income, standard transfer", "Split once"),
];

/** The gate-zero runs: each capability measured on testnet before any screen was built. */
export const gates = {
  payouts: payouts.runs.map((entry) => ({ seconds: entry.burnToMintMs / 1000, sent: fromUnits(entry.sent, 6), received: fromUnits(entry.received, 6) })),
  income: [incomeFast, incomeStandard].map((entry) => ({
    gate: entry.gate,
    finality: entry.burn.finalityThreshold,
    sent: fromUnits(String(entry.burn.amount), 6),
    attestedSeconds: entry.burnToAttestationMs / 1000,
    fee: fromUnits(String(entry.circleFee), 6),
    received: fromUnits(String(entry.receivedStellarUnits), 7),
    mint: recordedTx(entry.mint.hash),
  })),
  retry: { failed: recordedTx(retry.failed.hash), succeeded: recordedTx(retry.succeeded.hash) },
  split: {
    received: fromUnits(String(split.received), 7),
    repaid: fromUnits(String(split.split.repaid), 7),
    reserved: fromUnits(String(split.split.reserved), 7),
    released: fromUnits(String(split.split.released), 7),
    allocateAgain: split.refusedForKeeper.allocateAgain,
  },
  prices: { pool: prices.pool.usd, redstoneGapBps: prices.redstone.gapFromPoolBps },
};

const TRANSFER_STATES: readonly TransferState[] = [
  "SOURCE_SUBMITTING",
  "SOURCE_UNKNOWN",
  "SOURCE_REJECTED",
  "ATTESTATION_PENDING",
  "ATTESTED",
  "DESTINATION_SUBMITTING",
  "DELIVERY_CONFIRMED",
  "ALLOCATING",
  "RECONCILED",
  "ACTION_REQUIRED",
];
const FUNDS_STATES: readonly FundsState[] = ["unconfirmed", "not_sent", "in_transit", "delivered", "needs_attention"];
const INVOICE_STATES: readonly InvoiceStatus[] = ["not_open", "open", "paying", "partly_paid", "paid"];
const PLAN_KINDS: readonly PlanKind[] = ["cash", "cash_and_credit", "credit", "sell", "sell_and_credit"];
const DIRECTIONS: readonly Receipt["direction"][] = ["in", "out"];
const SPEEDS: readonly Receipt["speed"][] = ["fast", "standard"];

/** Narrows a recorded string to the union the app's types allow, or fails the build. */
function oneOf<T extends string>(allowed: readonly T[], value: string, what: string): T {
  const found = allowed.find((option) => option === value);
  if (found === undefined) throw new Error(`unexpected ${what} in a recorded file: ${value}`);
  return found;
}

function expectSame(recorded: string, expected: string, what: string): void {
  if (recorded !== expected) throw new Error(`${what} is ${recorded} in readings.json but ${expected} in evidence/`);
}

type RecordedReceipt = (typeof readings.receipts)[number];

function toReceipt(raw: RecordedReceipt): Receipt {
  return {
    id: raw.id,
    direction: oneOf(DIRECTIONS, raw.direction, "direction"),
    madeOutsideApp: false,
    followedAt: null,
    chain: raw.chain,
    speed: oneOf(SPEEDS, raw.speed, "speed"),
    state: oneOf(TRANSFER_STATES, raw.state, "transfer state"),
    funds: oneOf(FUNDS_STATES, raw.funds, "funds state"),
    problem: raw.problem,
    recipient: raw.recipient,
    sent: raw.sent,
    delivered: raw.delivered,
    fee: raw.fee,
    transactions: raw.transactions,
    allocation: raw.allocation,
    paymentsInAllocation: raw.paymentsInAllocation,
    timeline: raw.timeline.map(({ state, at }) => ({ state: oneOf(TRANSFER_STATES, state, "timeline state"), at })),
    scheduled: raw.scheduled,
  };
}

function recordedReceipt(id: string): Receipt {
  const raw = readings.receipts.find((receipt) => receipt.id === id);
  if (!raw) throw new Error(`receipt ${id} is not in readings.json`);
  return toReceipt(raw);
}

/**
 * The demo vault's round trip on 29 Dec 2026 as the API's receipts tell it: 1.00 USDC paid to Base from
 * credit, then a 2.00 USDC invoice paid from Base and split by the rule. The hashes must match evidence/demo/round-trip-c8738cdd856c-CAIETK7V.json.
 */
export const roundTrip = (() => {
  const out = recordedReceipt(demoLoop.credit.transfer);
  const income = recordedReceipt(baseIncome.transfer);
  expectSame(out.transactions.burn.hash, demoLoop.credit.source, "the payout's burn");
  expectSame(out.transactions.mint?.hash ?? "", demoLoop.credit.destination, "the payout's mint");
  expectSame(income.transactions.burn.hash, baseIncome.source, "the income's burn");
  expectSame(income.transactions.allocation?.hash ?? "", baseIncome.allocation, "the income's split");
  expectSame(income.allocation?.repaid ?? "", baseIncome.split.repaid, "the repaid share");
  return { out, income };
})();

/** The rule the demo vault splits income by, as the round trip set it and read it back. */
export const demoRule = (() => {
  const { repayBps, reserveBps, maxRepay } = demoLoop.rule;
  return { repayBps, reserveBps, maxRepay };
})();

export interface ChainPayout {
  receipt: Receipt;
  soldXlm: string;
  saleGot: string;
  borrowed: string;
  /** Circle's attestation and the mint after it, when the run timed them. */
  attestedMs: number | null;
  mintedMs: number | null;
  recordedAt: string;
}

interface PayoutFile {
  gate: string;
  recordedAt: string;
  chain: { name: string; domain: number };
  payout: {
    transaction: { hash: string };
    sale: { amount: string; received: string };
    borrowed: string;
    mint: { hash: string; url: string };
    recipient: string;
    sent: string;
    arrived: string;
    circleFee: string;
    burnToAttestationMs: number | null;
    attestationToMintMs: number | null;
  };
}

/** The registry's entry for a recorded run's chain, found by its CCTP domain. */
function registeredChain(domain: number): { key: string; name: string } {
  const chain = evmChainByDomain(domain);
  if (!chain) throw new Error(`a record names CCTP domain ${domain}, which the chain registry doesn't list`);
  return { key: chain.key, name: chain.name };
}

/**
 * A payout from the selling vault, recorded by a gate and absent from the API, shaped as a receipt.
 * The vault always burns at standard finality (STANDARD_FINALITY in contracts/stellar/vault/src/cctp.rs).
 */
function chainPayout(file: PayoutFile): ChainPayout {
  const { payout } = file;
  return {
    receipt: {
      id: file.gate,
      direction: "out",
      madeOutsideApp: false,
      followedAt: null,
      chain: registeredChain(file.chain.domain),
      speed: "standard",
      state: "RECONCILED",
      funds: "delivered",
      problem: null,
      recipient: payout.recipient,
      sent: fromUnits(payout.sent, 6),
      delivered: fromUnits(payout.arrived, 6),
      fee: fromUnits(payout.circleFee, 6),
      transactions: {
        burn: recordedTx(payout.transaction.hash),
        mint: { chain: file.chain.name, hash: payout.mint.hash, url: payout.mint.url },
        allocation: null,
      },
      allocation: null,
      paymentsInAllocation: 1,
      timeline: [],
      scheduled: null,
    },
    soldXlm: fromUnits(payout.sale.amount, 7),
    saleGot: fromUnits(payout.sale.received, 7),
    borrowed: fromUnits(payout.borrowed, 7),
    attestedMs: payout.burnToAttestationMs,
    mintedMs: payout.attestationToMintMs,
    recordedAt: file.recordedAt,
  };
}

/** How long Circle's attestation and the mint after it took on the one Ethereum payout whose run timed them. */
export const ethereumTiming = { attestedMs: latestEthereumPayout.payout.burnToAttestationMs, mintedMs: latestEthereumPayout.payout.attestationToMintMs };

export const chainPayouts = { arbitrum: chainPayout(arbitrumPayoutFile), ethereum: chainPayout(ethereumPayoutFile), amoy: chainPayout(amoyPayoutFile) };

export interface LatestPayout {
  chain: { key: string; name: string };
  delivered: string;
  mint: RecordedTx;
  at: string;
  /** Paid by a demo vault before this one, on a pool that's since been retired. */
  earlierVault: boolean;
}

/** The most recent recorded payout to each chain from a demo vault, as the runs on vault code c8738cdd recorded them. */
export const latestPayouts: LatestPayout[] = [
  {
    chain: { key: "base-sepolia", name: "Base Sepolia" },
    delivered: roundTrip.out.delivered ?? "0",
    mint: evmTx("Base Sepolia", demoLoop.credit.destination),
    at: demoLoop.recordedAt,
    earlierVault: false,
  },
  {
    chain: { key: "arbitrum-sepolia", name: "Arbitrum Sepolia" },
    delivered: latestPlans.outcome.recipientGot,
    mint: evmTx("Arbitrum Sepolia", latestPlans.mintTx),
    at: latestPlans.recordedAt,
    earlierVault: true,
  },
  {
    chain: { key: "ethereum-sepolia", name: "Ethereum Sepolia" },
    delivered: fromUnits(latestEthereumPayout.payout.arrived, 6),
    mint: evmTx("Ethereum Sepolia", latestEthereumPayout.payout.mint.hash),
    at: latestEthereumPayout.recordedAt,
    earlierVault: true,
  },
  {
    chain: { key: "polygon-amoy", name: "Polygon PoS Amoy" },
    delivered: fromUnits(amoyPayoutFile.payout.arrived, 6),
    mint: evmTx("Polygon PoS Amoy", amoyPayoutFile.payout.mint.hash),
    at: amoyPayoutFile.recordedAt,
    earlierVault: true,
  },
];

/** An invoice on the selling vault paid from Arbitrum Sepolia, minted on Stellar and split by the rule. */
export const arbitrumIncome = (() => {
  const { income } = arbitrumIncomeFile;
  const receipt: Receipt = {
    id: arbitrumIncomeFile.gate,
    direction: "in",
    madeOutsideApp: false,
    followedAt: null,
    chain: registeredChain(arbitrumIncomeFile.chain.domain),
    speed: "fast",
    state: "RECONCILED",
    funds: "delivered",
    problem: null,
    recipient: income.collection,
    sent: fromUnits(income.burn.amount, 6),
    delivered: fromUnits(income.receivedStellarUnits, 7),
    fee: fromUnits(income.circleFee, 6),
    transactions: {
      burn: { chain: arbitrumIncomeFile.chain.name, hash: income.burn.hash, url: income.burn.url },
      mint: recordedTx(income.mint.hash),
      allocation: recordedTx(income.allocation.transaction.hash),
    },
    allocation: { received: income.receivedStellarUnits, ...income.allocation.split },
    paymentsInAllocation: 1,
    timeline: [],
    scheduled: null,
  };
  return { receipt, attestedMs: income.burnToAttestationMs, mintedMs: income.attestationToMintMs, recordedAt: arbitrumIncomeFile.recordedAt };
})();

/** One real 2.00 USDC payment to Arbitrum Sepolia from the selling vault: every plan its quote priced, whole. */
export const quotedPayment = (() => {
  const quoted: Plan[] = plans.plans.map((raw) => ({ ...raw, kind: oneOf(PLAN_KINDS, raw.kind, "plan kind") }));
  const last = plans.timeline.at(-1);
  return {
    recordedAt: plans.recordedAt,
    destination: arbitrumPayoutFile.chain.name,
    recipientGets: plans.recipientGetsAtLeast,
    plans: quoted,
    chosen: oneOf(PLAN_KINDS, plans.chosen, "chosen plan"),
    recipientGot: plans.outcome.recipientGot,
    settledMs: last ? last.atMs : null,
    burn: recordedTx(plans.burnTx),
    mint: evmTx("Arbitrum Sepolia", plans.mintTx),
  };
})();

/**
 * The weekly payout's schedule as GET /vaults/:id/schedules returns one, after its first run was paid.
 * `missedRuns` is the API's sentence for RUN_WINDOW_DAYS, 3, in packages/domain/src/schedule.ts.
 */
export const scheduledPayment = (() => {
  const { schedule, run, receipt } = scheduled;
  const payee = readings.scheduledRunPayee;
  expectSame(payee.mint, scheduled.mint, "the scheduled run's mint");
  const last = scheduled.timeline.at(-1);
  const recorded: Schedule = {
    id: schedule.id,
    vault: split.vault,
    destination: receipt.chain.name,
    destinationChain: receipt.chain.key,
    recipient: payee.address,
    amount: schedule.amount,
    everyDays: schedule.everyDays,
    startsOn: schedule.startsOn,
    endsOn: null,
    maxTotal: schedule.maxTotal,
    claimedTotal: scheduled.outcome.recipientGot,
    funding: schedule.funding,
    allowCredit: schedule.allowCredit,
    memo: schedule.memo,
    signedBy: "owner",
    missedRuns: "skipped after 3 days, never paid late",
    open: null,
    runs: [{ dueOn: run.dueOn, status: "paid", quote: run.quote, transfer: run.transfer }],
    upcoming: scheduled.upcoming,
    confirmed: true,
    createdAt: scheduled.recordedAt,
  };
  return {
    schedule: recorded,
    recipientGot: scheduled.outcome.recipientGot,
    settledMs: last ? last.atMs : null,
    refused: scheduled.refused,
    burn: recordedTx(scheduled.burn),
    mint: evmTx("Base Sepolia", scheduled.mint),
  };
})();

/** The "Design review" invoice and its checkout, as the API answered when the landing was built. */
export const recordedInvoice: { invoice: Invoice; checkout: typeof readings.checkout; readAt: string } = {
  invoice: { ...readings.invoice, status: oneOf(INVOICE_STATES, readings.invoice.status, "invoice status"), payments: [] },
  checkout: readings.checkout,
  readAt: readings.readAt,
};
