import fundVault from "../../../../evidence/demo/fund-vault.json";
import paymentFromCredit from "../../../../evidence/payments/payment-from-credit.json";
import creditLimit from "../../../../evidence/payments/credit-limit.json";
import payouts from "../../../../evidence/gate-zero/G0.3.json";
import incomeFast from "../../../../evidence/gate-zero/G0.4-fast.json";
import incomeStandard from "../../../../evidence/gate-zero/G0.4-standard.json";
import wAddress from "../../../../evidence/gate-zero/G0.5.json";
import retry from "../../../../evidence/gate-zero/G0.6.json";
import split from "../../../../evidence/gate-zero/G0.7.json";
import prices from "../../../../evidence/gate-zero/G0.8.json";
import inCrashTwice from "../../../../evidence/settlement/in-crash-twice.json";
import inFast from "../../../../evidence/settlement/in-fast.json";
import inSettledByOthers from "../../../../evidence/settlement/in-settled-by-others.json";
import inStandard from "../../../../evidence/settlement/in-standard.json";
import outCrashAfterBurn from "../../../../evidence/settlement/out-crash-after-burn.json";
import outNeverSent from "../../../../evidence/settlement/out-never-sent.json";
import outOwnRelayCrash from "../../../../evidence/settlement/out-own-relay-crash.json";
import outTwoWorkers from "../../../../evidence/settlement/out-two-workers.json";
import scheduled from "../../../../evidence/payments/scheduled-run.json";
import plans from "../../../../evidence/payments/three-plans.json";
import { fromUnits } from "./format.ts";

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

/** The demo vault's readings around one payment from credit and one income, recorded 24 Dec 2026. */
export const demo = {
  recordedAt: fundVault.recordedAt,
  before: fundVault.before as Snapshot,
  afterCredit: fundVault.afterCredit as Snapshot,
  afterIncome: fundVault.afterIncome as Snapshot,
  credit: { amount: fundVault.credit.amount, burn: recordedTx(fundVault.credit.source), mint: recordedTx(fundVault.credit.destination) },
  income: {
    amount: fundVault.income.amount,
    transfer: fundVault.income.transfer,
    burn: recordedTx(fundVault.income.source),
    mint: recordedTx(fundVault.income.destination),
    allocation: recordedTx(fundVault.income.allocation),
    split: {
      received: fromUnits(fundVault.income.split.received, 7),
      repaid: fromUnits(fundVault.income.split.repaid, 7),
      reserved: fromUnits(fundVault.income.split.reserved, 7),
      released: fromUnits(fundVault.income.split.released, 7),
    },
  },
};

function fee(sentSixDecimals: string, receivedSevenDecimals: string): string {
  const sent = BigInt(sentSixDecimals.replace(".", "")) * 10n;
  return fromUnits(String(sent - BigInt(receivedSevenDecimals)), 7);
}

export const incomeFee = fee(fundVault.income.amount, fundVault.income.split.received);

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
  burn: RecordedTx;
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
    burn: recordedTx(file.burn),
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
  prices: { pool: prices.pool.usd, reflectorGapBps: prices.reflector.gapFromPoolBps, redstoneGapBps: prices.redstone.gapFromPoolBps },
};


export interface PlanOption {
  kind: "sell" | "credit" | "sell_and_credit";
  sold: { amount: string; expected: string } | null;
  borrowed: string;
  debtBefore: string;
  debtAfter: string;
  collateralBefore: string;
  collateralAfter: string;
  healthAfter: string | null;
  saleCost: string;
}

/** One real 2 USDC payment to Arbitrum Sepolia, quoted three ways from the selling vault and paid with the mix. */
export const threePlans = {
  recipientGets: plans.recipientGetsAtLeast,
  burn: plans.burn,
  chosen: plans.chosen,
  options: (["sell", "credit", "sell_and_credit"] as const).map((kind): PlanOption => {
    const plan = plans.plans.find((candidate) => candidate.kind === kind)!;
    return {
      kind,
      sold: plan.sold ? { amount: plan.sold.amount, expected: plan.sold.expected } : null,
      borrowed: plan.borrowed,
      debtBefore: plan.debtBefore,
      debtAfter: plan.debtAfter,
      collateralBefore: plan.collateralBefore,
      collateralAfter: plan.collateralAfter,
      healthAfter: plan.healthAfter,
      saleCost: plan.saleCost,
    };
  }),
  burnTx: recordedTx(plans.burnTx),
  mintTx: evmTx("Arbitrum Sepolia", plans.mintTx),
  recipientGot: plans.outcome.recipientGot,
};

/** A weekly payout's run, confirmed by the owner, quoted on the schedule's terms and paid from cash. */
export const scheduledRun = {
  memo: scheduled.schedule.memo,
  amount: scheduled.schedule.amount,
  everyDays: scheduled.schedule.everyDays,
  maxTotal: scheduled.schedule.maxTotal,
  funding: scheduled.schedule.funding,
  dueOn: scheduled.run.dueOn,
  upcoming: scheduled.upcoming,
  recipientGot: scheduled.outcome.recipientGot,
  burnTx: recordedTx(scheduled.burn),
  mintTx: evmTx("Base Sepolia", scheduled.mint),
  receipt: scheduled.receipt.path,
  refused: scheduled.refused,
};
