/**
 * Scheduled-run gate: a weekly payout set up through the real API and confirmed with the owner's signature, its open
 * run quoted on the schedule's own terms,
 * signed by the owner as a wallet would and settled by the real worker. A second quote for the same run is refused,
 * and the receipt names the schedule and the run it paid.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { assert, requireEnv } from "@veltrin/chains/util";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import { connect, LOCAL_DATABASE_URL } from "@veltrin/store/database";
import { find, history } from "@veltrin/store/transfers";
import { sign, startApi, type BuiltBody, type PaymentBody, type QuoteBody } from "./lib/api.ts";
import { record } from "./lib/evidence.ts";
import { deployedVault, RUN } from "./lib/vault.ts";
import { position as vaultPosition } from "./lib/position.ts";
import { startWorker, waitForState } from "./lib/worker.ts";

const AMOUNT = "1";
const LIMIT = "4";
const MEMO = "Design retainer, invoice VT-2026-012";
const SETTLE_MS = 6 * 60_000;

interface ScheduleBody {
  id: string;
  confirmed: boolean;
  transaction?: string;
  open: string | null;
  claimedTotal: string;
  funding: string;
  runs: { dueOn: string; status: string; quote: string | null; transfer: string | null }[];
  upcoming: string[];
}

interface ReceiptBody {
  id: string;
  delivered: string | null;
  chain: { key: string; name: string } | null;
  scheduled: { schedule: string; dueOn: string; memo: string; everyDays: number } | null;
  transactions: { burn: { url: string }; mint: { url: string } | null };
}

const databaseUrl = process.env.DATABASE_URL ?? LOCAL_DATABASE_URL;
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("PAYER_SECRET"));
const vault = await deployedVault();
const payee = privateKeyToAccount(keccak256(requireEnv("BASE_SECRET") as Hex)).address;
const today = new Date().toISOString().slice(0, 10);

const api = await startApi(databaseUrl, owner.publicKey());
const call = api.call;
const worker = startWorker(databaseUrl);
const sql = connect(databaseUrl);
try {
  const before = await vaultPosition(owner, vault);
  const heldBefore = await baseUsdcBalance(payee);

  const created = await call<ScheduleBody>("POST", "/schedules", {
    vault,
    destination: "base-sepolia",
    recipient: payee,
    amount: AMOUNT,
    everyDays: 7,
    startsOn: today,
    maxTotal: LIMIT,
    memo: MEMO,
    allowCredit: false,
  });
  assert(created.status === 201 && created.body.transaction !== undefined, `schedule: ${JSON.stringify(created.body)}`);
  assert(!created.body.confirmed, "a schedule counted before its owner signed for it");
  const unconfirmed = await call<QuoteBody>("POST", "/quotes", { schedule: created.body.id });
  assert(unconfirmed.status === 409, `an unconfirmed schedule's run got ${unconfirmed.status}`);
  const forged = await call<ScheduleBody>("POST", `/schedules/${created.body.id}/confirm`, { transaction: sign(created.body.transaction, stranger) });
  assert(forged.status === 422, `a stranger's confirmation got ${forged.status}`);
  const confirmed = await call<ScheduleBody>("POST", `/schedules/${created.body.id}/confirm`, { transaction: sign(created.body.transaction, owner) });
  assert(confirmed.status === 200 && confirmed.body.confirmed, `confirm: ${JSON.stringify(confirmed.body)}`);
  const schedule = confirmed.body;
  assert(schedule.open === today, `expected today's run open, got ${schedule.open}`);

  const quote = await call<QuoteBody>("POST", "/quotes", { schedule: schedule.id });
  assert(quote.status === 201, `quote: ${JSON.stringify(quote.body)}`);
  const plan = quote.body.plans.find(({ kind }) => kind === quote.body.recommended);
  assert(plan !== undefined && plan.feasible && plan.kind === "cash", `a cash-only run should pay from cash, got ${JSON.stringify(quote.body.plans)}`);
  assert(quote.body.plans.every(({ kind, feasible }) => kind === "cash" || !feasible), "a cash-only schedule offered a plan that borrows or sells");

  const built = await call<BuiltBody>("POST", `/quotes/${quote.body.id}/transaction`, { plan: plan.kind });
  assert(built.status === 201, `transaction: ${JSON.stringify(built.body)}`);
  const paid = await call<PaymentBody>("POST", "/payments", { quote: quote.body.id, transaction: sign(built.body.transaction, owner) });
  assert(paid.status === 202 && paid.body.sent === "sent", `payment: ${JSON.stringify(paid.body)}`);

  const again = await call<QuoteBody>("POST", "/quotes", { schedule: schedule.id });
  assert(again.status === 409, `a second quote for the same run got ${again.status}`);

  const settled = await waitForState(sql, paid.body.transfer, ["DELIVERY_CONFIRMED", "RECONCILED"], SETTLE_MS);
  const after = await vaultPosition(owner, vault);
  const received = (await baseUsdcBalance(payee)) - heldBefore;
  const promised = parseUnits(quote.body.recipientGetsAtLeast, 6);
  assert(received >= promised, `the payee received ${received}, promised at least ${promised}`);
  assert(after.debt <= before.debt + 1_000n, "a cash-only run added debt");

  const receipt = await call<ReceiptBody>("GET", `/receipts/${settled.id}`);
  assert(receipt.status === 200, `receipt: ${JSON.stringify(receipt.body)}`);
  assert(receipt.body.scheduled?.schedule === schedule.id && receipt.body.scheduled.dueOn === today, `the receipt doesn't name the run: ${JSON.stringify(receipt.body.scheduled)}`);
  const view = await call<ScheduleBody>("GET", `/schedules/${schedule.id}`);
  const run = view.body.runs.find(({ dueOn }) => dueOn === today);
  assert(run?.transfer === settled.id, `the schedule doesn't show the run paid by ${settled.id}: ${JSON.stringify(view.body.runs)}`);

  const events = await history(sql, settled.id);
  const start = events[0]!.at.getTime();
  await record(
    `scheduled-run-${RUN}`,
    {
      schedule: { id: schedule.id, memo: MEMO, amount: AMOUNT, everyDays: 7, startsOn: today, maxTotal: LIMIT, allowCredit: false, funding: schedule.funding },
      run: { dueOn: today, quote: quote.body.id, transfer: settled.id, status: run.status },
      refused: { runBeforeConfirmation: unconfirmed.body.error, strangersConfirmation: forged.body.error, secondQuoteForTheRun: again.body.error },
      burn: settled.sourceTx,
      mint: settled.destinationTx,
      receipt: { path: `/receipts/${settled.id}`, chain: receipt.body.chain, scheduled: receipt.body.scheduled, burn: receipt.body.transactions.burn.url, mint: receipt.body.transactions.mint?.url ?? null },
      review: { plan: plan.kind, recipientGetsAtLeast: quote.body.recipientGetsAtLeast, burn: quote.body.burn, maxFee: quote.body.maxFee },
      outcome: {
        recipientGot: formatUnits(received, 6),
        cashBefore: formatUnits(before.cash, 7),
        cashAfter: formatUnits(after.cash, 7),
        debtBefore: formatUnits(before.debt, 7),
        debtAfter: formatUnits(after.debt, 7),
      },
      upcoming: view.body.upcoming,
      timeline: events.map(({ to, at }) => ({ state: to, atMs: at.getTime() - start })),
      state: (await find(sql, settled.id))!.state,
    },
    "payments",
  );
} finally {
  await worker.stop();
  await api.stop();
  await sql.end();
}
