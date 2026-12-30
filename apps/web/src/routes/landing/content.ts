import { arbitrumIncome, baselines, chainPayouts, crashes, demo, ethereumTiming, gates, quotedPayment, recordedInvoice, roundTrip, scheduledPayment } from "../../lib/evidence.ts";
import type { PlanKind, Receipt } from "../../lib/api.ts";
import { day, money, owed } from "../../lib/format.ts";
import { WAYS_IN } from "../../lib/ways-in.ts";
import type { LogoName } from "../../ui/brand.tsx";

/**
 * Every sentence the landing says, and every number in those sentences, in one module so the tests can
 * hold each figure to its evidence file. Components take their words from here.
 */

const tenths = (ms: number): string => `${(ms / 1000).toFixed(1)}\u00a0s`;

function timelineSpanMs(receipt: Receipt): number {
  const first = receipt.timeline[0];
  const last = receipt.timeline.at(-1);
  return first && last ? Date.parse(last.at) - Date.parse(first.at) : 0;
}

export const RECEIPT_OUT = `/receipt/${roundTrip.out.id}`;
export const CHECKOUT = `/checkout/${recordedInvoice.invoice.id}`;
export const SPLIT_TITLE = "How each payment you get splits";

export const hero = {
  label: "Live on Stellar testnet",
  headline: { first: "Pay with credit.", second: "Your income repays it." },
  sub: "Send USDC to Base, Arbitrum, Ethereum or Polygon on credit against the XLM you keep on Stellar.",
  primary: { ...WAYS_IN.start, note: "No wallet needed. Face ID or your fingerprint signs." },
  secondary: WAYS_IN.demo,
  wallet: WAYS_IN.wallet,
  signIn: { ...WAYS_IN.signIn, lead: "Already started?" },
  loop: {
    title: "Demo vault",
    when: day(roundTrip.out.timeline[0]?.at ?? demo.recordedAt),
    steps: {
      paid: "Paid out",
      debtUp: "Debt up",
      got: "Got paid",
      split: "Split",
      debtDown: "Debt down",
    },
    debtBefore: owed(demo.before.debt),
    debtAfterPayment: owed(demo.afterCredit.debt),
    debtAfterIncome: owed(demo.afterIncome.debt),
    paidNote: `From credit. Cash stayed at ${money(demo.afterCredit.cash)}.`,
    repaidNote: "Your rule repaid it. You signed nothing.",
  },
};

export interface BuiltOnMark {
  name: string;
  role: string;
  /** Soroswap ships as a full wordmark, Arbitrum by name only. */
  logo: LogoName | "soroswap" | null;
}

export const builtOn: { title: string; marks: BuiltOnMark[] } = {
  title: "Built on",
  marks: [
    { name: "Stellar", role: "Your vault", logo: "stellar" },
    { name: "USDC", role: "What moves", logo: "usdc" },
    { name: "Circle", role: "Carries it across (CCTP)", logo: "circle" },
    { name: "Blend", role: "Lends against your XLM", logo: "blend" },
    { name: "Soroswap", role: "Sells XLM", logo: "soroswap" },
    { name: "Reflector", role: "Prices XLM for the pool", logo: "reflector" },
    { name: "RedStone", role: "Checks that price", logo: "redstone" },
    { name: "Base", role: "Payouts and income", logo: "base" },
    { name: "Ethereum", role: "Payouts and income", logo: "ethereum" },
    { name: "Arbitrum", role: "Payouts and income", logo: null },
    { name: "Polygon", role: "Payouts and income", logo: "polygon" },
  ],
};

export const whatItDoes = {
  id: "how",
  label: "What it does",
  title: "One vault runs the whole loop.",
  sub: "Your vault is a Stellar contract you own. It holds your XLM, your cash and your debt.",
  cards: {
    pay: { title: "Pay out", body: "Send USDC to Base, Arbitrum, Ethereum or Polygon from your vault.", to: "#receipts" },
    fund: { title: "Fund it your way", body: "Use cash, borrow against your XLM, sell some, or mix the two.", to: "#fund" },
    getPaid: { title: "Get paid", body: "Each invoice gets its own address. Clients pay from Base, Arbitrum, Ethereum or Polygon.", to: "#get-paid" },
    repay: { title: "Repay from income", body: "Income repays debt, fills a reserve and pays you, by the shares you set.", to: "#repay" },
    check: { title: "Check every step", body: "Every payment ends in a receipt with both chains' hashes.", to: "#check" },
  },
};

const { invoice, checkout } = recordedInvoice;

export const parties = {
  label: "Who's involved",
  title: "Only you need a Veltrin vault.",
  sub: "The person you pay and the client who pays you use the wallets they already have.",
  you: {
    title: "You",
    body: "Connect a Stellar wallet, deploy your vault in one transaction and set your rule.",
    link: { label: "Connect wallet", to: "/connect" },
    loading: "Reading the demo vault",
    failed: "The demo vault's live reading didn't load. Open the demo to see it.",
  },
  payee: {
    title: "Who you pay",
    body: "They get USDC at their own address on Base, Arbitrum, Ethereum or Polygon. No sign-up, no app.",
    link: { label: "See their receipt", to: RECEIPT_OUT },
    got: `Got ${money(roundTrip.out.delivered ?? "0", 6)} USDC`,
  },
  payer: {
    title: "Who pays you",
    body: "They open your invoice link and pay from their own wallet on Base, Arbitrum, Ethereum or Polygon.",
    link: { label: "See the checkout", to: CHECKOUT },
    head: `Pay ${money(invoice.amount)} USDC for ${invoice.title}.`,
    fee: `${owed(checkout.maxFee, 4)} USDC`,
    sendLabel: `You send on ${checkout.chainName}`,
    send: `${owed(checkout.send, 4)} USDC`,
  },
};

const PLANS_SHOWN: readonly PlanKind[] = ["cash", "sell", "credit", "sell_and_credit"];
const sellAndBorrow = quotedPayment.plans.find(({ kind }) => kind === quotedPayment.chosen);

export const fund = {
  id: "fund",
  step: 1,
  label: "Fund a payment",
  title: "Choose to sell, borrow or both.",
  body: "Each quote prices every way to pay: cash, a sale of XLM on Soroswap, a Blend loan, or a mix, with the debt and health after each. You sign one transaction. If any step fails, nothing is sold, borrowed or sent.",
  link: { label: "Read how quotes work", to: "/docs/fund-a-payment" },
  caption: `The plans one real quote priced for ${money(quotedPayment.recipientGets)} USDC to ${quotedPayment.destination} on ${day(quotedPayment.recordedAt)}. The owner chose to sell ${money(sellAndBorrow?.sold?.amount ?? "0")} XLM and borrow ${owed(sellAndBorrow?.borrowed ?? "0")}.`,
  head: `${money(quotedPayment.recipientGets)} USDC to ${quotedPayment.destination}`,
  shown: PLANS_SHOWN,
  outcome: `${money(quotedPayment.recipientGot, 6)} arrived on ${quotedPayment.destination}${quotedPayment.settledMs === null ? "" : `, settled in ${tenths(quotedPayment.settledMs)}`}`,
};

const arbIncome = arbitrumIncome.receipt;

export const getPaid = {
  id: "get-paid",
  step: 2,
  label: "Get paid",
  title: "Every invoice gets its own address.",
  body: "Each invoice opens its own collection address on Stellar. Your client pays from their wallet on Base, Arbitrum, Ethereum or Polygon, Circle signs the transfer, and Veltrin's worker mints it to that invoice's address. Export one as PDF or all of them as CSV.",
  link: { label: "Download the invoice PDF", path: `/invoices/${invoice.id}.pdf` },
  invoiceMade: `Made ${day(invoice.createdAt)}`,
  landedHead: `Another invoice, paid from ${arbIncome.chain?.name ?? "Arbitrum Sepolia"} on ${day(arbitrumIncome.recordedAt)}`,
  landed: {
    sent: `${money(arbIncome.sent ?? "0", 6)} USDC`,
    fee: `${owed(arbIncome.fee ?? "0", 6)} USDC`,
    arrived: `${money(arbIncome.delivered ?? "0", 6)} USDC`,
    timing: `Circle signed it in ${tenths(arbitrumIncome.attestedMs)}, minted on Stellar ${tenths(arbitrumIncome.mintedMs)} later`,
  },
};

const incomeIn = roundTrip.income;

export const repay = {
  id: "repay",
  step: 3,
  label: "Repay from income",
  title: "Income lands and the debt falls.",
  body: "Set your rule once in basis points: how much of each payment repays debt, how much goes to a reserve, and the rest goes to you, with a cap on repayment. Anyone can apply the rule, and it can't do anything else.",
  link: { label: "See the split on chain", href: incomeIn.transactions.allocation?.url ?? "" },
  landed: `${money(incomeIn.delivered ?? "0", 6)} USDC landed from ${incomeIn.chain?.name ?? "Base Sepolia"}`,
  debtFrom: owed(demo.afterCredit.debt),
  debtTo: owed(demo.afterIncome.debt),
  healthFrom: money(demo.afterCredit.health),
  healthTo: money(demo.afterIncome.health),
  reserveFrom: money(demo.afterCredit.reserve),
  reserveTo: money(demo.afterIncome.reserve),
  repaid: money(demo.income.split.repaid, 5),
};

const run = scheduledPayment.schedule.runs[0];

export const schedules = {
  id: "schedules",
  step: 4,
  label: "Repeat payments",
  title: "Repeat payments on a schedule.",
  body: "Pay the same person every 1, 7, 14 or 30 days, up to a total you set. With a wallet, each run waits for your signature. With a passkey, you sign once and Veltrin's scheduler key pays each run from cash. A run is paid once, or skipped, never twice or late.",
  link: { label: "See the run on Basescan", href: scheduledPayment.mint.url },
  caption: `A weekly schedule of ${money(scheduledPayment.schedule.amount)} USDC to Base Sepolia, with its first run paid on ${day(run?.dueOn ?? scheduledPayment.schedule.startsOn)}.`,
  outcome: `${money(scheduledPayment.recipientGot, 6)} arrived on Base Sepolia${scheduledPayment.settledMs === null ? "" : `, settled in ${tenths(scheduledPayment.settledMs)}`}`,
  refusals: ["A run before you confirmed the schedule", "A second quote for the same run"],
};

/** On a phone the table keeps one crash after a burn, one during delivery and one during an income. */
const MOBILE_RUNS = ["out-crash-after-burn", "out-own-relay-crash", "in-crash-twice"];

export const survives = {
  id: "failure",
  step: 5,
  label: "Survives failure",
  title: "Kill the worker. Nothing pays twice.",
  body: "The worker saves each Stellar hash before it sends, so a new worker picks up where the last one stopped. We killed it after a burn, killed it twice during an income, and ran two at once. Each payment landed once.",
  link: { label: "Read every crash run", to: "/docs/evidence" },
  footnote: `Where less arrived than left, the gap is Circle's fee. Recorded ${day(crashes[0]?.recordedAt ?? demo.recordedAt)}, the worker killed with SIGKILL.`,
  rows: crashes.map((crash) => ({
    what: crash.what,
    left: money(crash.left, 6),
    arrived: crash.delivered === null ? "Nothing" : money(crash.delivered, 6),
    outcome: crash.outcome,
    took: crash.delivered === null ? `Expired at ${crash.seconds.toFixed(1)} s` : `${crash.seconds.toFixed(1)} s`,
    burn: crash.burn,
    landed: crash.mint,
    onMobile: MOBILE_RUNS.includes(crash.gate),
  })),
};

const chainSeconds = ({ attestedMs, mintedMs }: { attestedMs: number | null; mintedMs: number | null }): number => ((attestedMs ?? 0) + (mintedMs ?? 0)) / 1000;
const payoutSeconds = [...gates.payouts.map(({ seconds }) => seconds), chainSeconds(chainPayouts.arbitrum), chainSeconds(ethereumTiming), chainSeconds(chainPayouts.amoy)];
const killedRuns = crashes.filter(({ delivered }) => delivered !== null);
const fastIncome = baselines.find(({ what }) => what.includes("fast"));

export const measured = {
  id: "measured",
  label: "Measured",
  title: "Every number here is on chain.",
  sub: "Real testnet transfers, timed by the worker that ran them.",
  stats: [
    {
      label: "Burn to mint",
      value: `${Math.round(Math.min(...payoutSeconds))} to ${Math.round(Math.max(...payoutSeconds))} s`,
      body: `${payoutSeconds.length} payouts from Stellar, minted on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy.`,
    },
    {
      label: "Income split by rule",
      value: `${(fastIncome?.seconds ?? 0).toFixed(1)} s`,
      body: "From a payer's send on Base Sepolia to the split on Stellar.",
    },
    {
      label: "Paid twice",
      value: `0 of ${killedRuns.length}`,
      body: "Runs where the worker was killed, doubled or beaten to a step.",
    },
  ],
  footnote: "Stellar testnet with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy, 20, 24, 25 and 28 Dec 2026, on vaults and a pool since retired. Test funds only. Each figure comes from a run recorded in the project's evidence files.",
};

const arb = chainPayouts.arbitrum;
const eth = chainPayouts.ethereum;
const amoy = chainPayouts.amoy;

export const receipts = {
  id: "receipts",
  label: "Receipts",
  title: "One real payment on each chain we pay.",
  tabs: [
    {
      key: "base",
      tab: "Base",
      receipt: roundTrip.out,
      record: `Paid ${money(roundTrip.out.delivered ?? "0")} USDC to Base Sepolia from credit. The vault kept its ${money(demo.afterCredit.cash)} cash, and the debt rose by what left.`,
      attribution: `Receipt ${roundTrip.out.id.slice(0, 8)}, ${day(roundTrip.out.timeline[0]?.at ?? demo.recordedAt)}, settled in ${tenths(timelineSpanMs(roundTrip.out))}`,
      link: { label: "Open the receipt", href: RECEIPT_OUT, external: false },
    },
    {
      key: "arbitrum",
      tab: "Arbitrum",
      receipt: arb.receipt,
      record: `Paid ${money(arb.receipt.delivered ?? "0")} USDC to Arbitrum Sepolia by selling ${money(arb.soldXlm)} XLM and borrowing ${owed(arb.borrowed)} USDC, in one Stellar transaction.`,
      attribution: `${day(arb.recordedAt)}, Circle signed it in ${tenths(arb.attestedMs ?? 0)}, minted ${tenths(arb.mintedMs ?? 0)} later, from an earlier vault`,
      link: { label: "See it on Arbiscan", href: arb.receipt.transactions.mint?.url ?? "", external: true },
    },
    {
      key: "ethereum",
      tab: "Ethereum",
      receipt: eth.receipt,
      record: `Paid ${money(eth.receipt.delivered ?? "0")} USDC to Ethereum Sepolia by selling ${money(eth.soldXlm)} XLM for ${money(eth.saleGot)} USDC. No debt taken.`,
      attribution: `${day(eth.recordedAt)}, from an earlier vault`,
      link: { label: "See it on Etherscan", href: eth.receipt.transactions.mint?.url ?? "", external: true },
    },
    {
      key: "polygon",
      tab: "Polygon",
      receipt: amoy.receipt,
      record: `Paid ${money(amoy.receipt.delivered ?? "0")} USDC to Polygon PoS Amoy by selling ${money(amoy.soldXlm)} XLM for ${money(amoy.saleGot)} USDC. No debt taken.`,
      attribution: `${day(amoy.recordedAt)}, Circle signed it in ${tenths(amoy.attestedMs ?? 0)}, minted ${tenths(amoy.mintedMs ?? 0)} later, from an earlier vault`,
      link: { label: "See it on PolygonScan", href: amoy.receipt.transactions.mint?.url ?? "", external: true },
    },
  ],
};

export const closing = {
  title: "Start with a passkey, or watch the demo first.",
  sub: "A passkey makes your account and vault on Stellar testnet, and Veltrin pays the network fees. The demo is a funded vault you can watch, read-only.",
  primary: WAYS_IN.start,
  secondary: WAYS_IN.demo,
  wallet: WAYS_IN.wallet,
  signIn: { ...WAYS_IN.signIn, lead: "Already started?" },
};

export const checkOurWork = {
  id: "check",
  label: "Check our work",
  title: "Check our work before you trust it.",
  cards: [
    { title: "How Veltrin works, with a transaction for every step", body: "The vault, the planner, income and the rule, each with the testnet hash that proves it.", to: "/docs" },
    { title: "Every crash run, with both chains' hashes", body: "Workers killed mid-payment, raced and beaten to a step, and where every unit ended up.", to: "/docs/evidence" },
    { title: "What each party could do, and what stops them", body: "What only the owner's signature can do, the keys the API and the worker hold, and what each key can reach.", to: "/security" },
    { title: "The limits of this build", body: "Testnet only, one collateral asset, quotes valid for two minutes, and a capped demo payer.", to: "/limits" },
    { title: "The contracts every vault runs", body: "The uploaded code hashes for the vault and the collection, to check against a build.", to: "/docs/contracts" },
    { title: "Live status of the API, the worker and Stellar", body: "Readiness, the latest ledger and the demo payer's allowance for today.", to: "/status" },
  ],
};

export const footer = {
  nameCard: ["vel: and/or · trinus: threefold", "Pay with cash or credit. Every payment back splits three ways."],
  groups: [
    {
      title: "Product",
      links: [
        { label: "Open the demo", to: "/demo" },
        { label: "Connect wallet", to: "/connect" },
        { label: "Get started", to: "/start" },
      ],
    },
    {
      title: "Proof",
      links: [
        { label: "How it works", to: "/docs" },
        { label: "Status", to: "/status" },
        { label: "Security", to: "/security" },
        { label: "Limits", to: "/limits" },
      ],
    },
    { title: "Project", links: [{ label: "About", to: "/about" }] },
    {
      title: "Built on",
      links: [
        { label: "Stellar", href: "https://stellar.org" },
        { label: "Circle", href: "https://www.circle.com" },
        { label: "Blend", href: "https://www.blend.capital" },
        { label: "Soroswap", href: "https://soroswap.finance" },
      ],
    },
  ],
  legal: [
    "Veltrin runs on Stellar testnet with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. No real money moves. The demo vault is funded with test assets claimed from public faucets.",
    "All of Veltrin's code was written from 20 Dec 2026 on.",
    "Logos name the project they stand for and are used unaltered. Arbitrum appears by name only. Icons by Lucide (ISC). Type is Switzer from Indian Type Foundry.",
  ],
};

const NOT_COPY = new Set(["receipt", "burn", "landed", "to", "href", "path", "logo", "id", "key", "external", "onMobile", "shown", "step"]);

/** Every sentence and label the landing shows, for the copy tests. */
export function allCopy(): string[] {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object" && value !== null) {
      for (const [key, inner] of Object.entries(value)) if (!NOT_COPY.has(key)) walk(inner);
    }
  };
  walk([hero, builtOn, whatItDoes, parties, fund, getPaid, repay, schedules, survives, measured, receipts, closing, checkOurWork, footer]);
  return out;
}
