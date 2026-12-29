/**
 * Runs the demo vault's loop on the deployed API and its worker: the owner sets the income rule, pays
 * 1 USDC to Base from credit, then opens a 2 USDC invoice that Veltrin's demo payer pays from Base.
 * The production worker mints it on Stellar and splits it by the rule. Records every hash and a
 * snapshot of the vault before, after the payment and after the split, the round trip the landing shows.
 *
 *   VELTRIN_API=https://api.veltrin.xyz pnpm gate scripts/demo/round-trip.ts
 */
import { Keypair } from "@stellar/stellar-sdk";
import { assert, requireEnv } from "@veltrin/chains/util";
import type { State } from "@veltrin/domain/transfer";
import { formatUnits } from "@veltrin/domain/units";
import { sign, type BuiltBody, type PaymentBody, type QuoteBody } from "../gates/lib/api.ts";
import { backend } from "../gates/lib/backend.ts";
import { record } from "../gates/lib/evidence.ts";
import { retried } from "../gates/lib/policy-run.ts";
import { position } from "../gates/lib/position.ts";
import { deployedVault, RUN } from "../gates/lib/vault.ts";

const RULE = { repayBps: 5000, reserveBps: 2000, maxRepay: "50" };
const CREDIT_PAYMENT = "1";
const INVOICE = { title: "Logo cleanup", amount: "2" };
/** The demo payer's own Base address, so the payment tops its balance back up. */
const PAYEE = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";
const DAYS = 86_400_000;
const SETTLE_MS = 15 * 60_000;

interface Built {
  transaction: string;
  signer: string;
}

assert(Boolean(process.env.VELTRIN_API), "set VELTRIN_API to the deployed API, since the demo vault's loop runs on its worker");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const vault = await deployedVault();
const server = await backend(owner.publicKey());

const stellar = (units: bigint) => formatUnits(units, 7);
const snapshot = async () => {
  const { cash, reserve, debt, health, credit } = await retried("reading the vault", () => position(owner, vault));
  return { cash: stellar(cash), reserve: stellar(reserve), debt: stellar(debt), credit: stellar(credit), health: health === null ? null : stellar(health) };
};

/** Signs what the API built as the owner and sends it, returning the hash once a ledger holds it. */
async function signAndSend(built: Built, what: string): Promise<string> {
  assert(built.signer === owner.publicKey(), `${what} must be signed by ${built.signer}`);
  const sent = await server.call<{ hash: string; confirmed: boolean }>("POST", "/transactions", { transaction: sign(built.transaction, owner) });
  assert(sent.status === 200 && sent.body.confirmed, `${what}: ${JSON.stringify(sent.body)}`);
  return sent.body.hash;
}

async function settled(id: string, states: State[] = ["RECONCILED"]) {
  const transfer = await server.waitFor(id, states, SETTLE_MS);
  return { transfer: id, state: transfer.state, source: transfer.sourceTx, destination: transfer.destinationTx, allocation: transfer.allocationTx, split: transfer.allocation };
}

try {
  const before = await snapshot();

  const ruleTx = await server.call<Built>("POST", `/vaults/${vault}/transactions`, { action: "set_rule", ...RULE });
  assert(ruleTx.status === 201, `set_rule: ${JSON.stringify(ruleTx.body)}`);
  const ruleSet = await signAndSend(ruleTx.body, "setting the rule");
  const { body: read } = await server.call<{ rule: unknown }>("GET", `/vaults/${vault}`);
  console.log(`rule set in ${ruleSet}: ${JSON.stringify(read.rule)}`);

  const quote = await server.call<QuoteBody>("POST", "/quotes", { vault, recipient: PAYEE, amount: CREDIT_PAYMENT, allowBorrow: true, objective: "keep_cash" });
  assert(quote.status === 201, `quote: ${JSON.stringify(quote.body)}`);
  const built = await server.call<BuiltBody>("POST", `/quotes/${quote.body.id}/transaction`, { plan: "credit" });
  assert(built.status === 201, `transaction: ${JSON.stringify(built.body)}`);
  const paid = await server.call<PaymentBody>("POST", "/payments", { quote: quote.body.id, transaction: sign(built.body.transaction, owner) });
  assert(paid.status === 202 && paid.body.sent === "sent", `payment: ${JSON.stringify(paid.body)}`);
  const credit = await settled(paid.body.transfer);
  const afterCredit = await snapshot();
  console.log(`paid ${CREDIT_PAYMENT} USDC to ${PAYEE} from credit: ${JSON.stringify(credit)}`);

  const dueOn = new Date(Date.now() + 14 * DAYS).toISOString().slice(0, 10);
  const made = await server.call<{ invoice: { id: string; collection: string }; open: Built }>("POST", "/invoices", { vault, ...INVOICE, dueOn });
  assert(made.status === 201, `invoice: ${JSON.stringify(made.body)}`);
  const opened = await signAndSend(made.body.open, "opening the invoice's address");
  const demoPaid = await server.call<{ transfer: string }>("POST", `/invoices/${made.body.invoice.id}/demo-payment`);
  assert(demoPaid.status === 202, `demo payment: ${JSON.stringify(demoPaid.body)}`);
  const income = { invoice: made.body.invoice.id, ...INVOICE, chain: "base-sepolia", paidBy: "the demo payer", opened, ...(await settled(demoPaid.body.transfer)) };
  assert(income.allocation !== null, `the income ${income.transfer} settled without a split`);
  const afterIncome = await snapshot();
  console.log(`invoice ${income.invoice} paid and split: ${JSON.stringify(income.split)}`);

  await record(
    `round-trip-${RUN}-${vault.slice(0, 8)}`,
    {
      vault,
      api: server.api,
      meaning:
        "The demo vault's loop on the official Blend v2.1 pool, through the deployed API and its worker. The owner set the rule, then paid out from credit, so the debt rose. A 2 USDC invoice paid from Base by Veltrin's demo payer was minted on Stellar and split by the rule, so part of it repaid the debt. The owner signed nothing after the invoice was opened. The 1 USDC payout went to the demo payer's own Base address, the same address that then paid the invoice, to keep the demo payer funded, so that USDC went round in a circle.",
      unit: "USDC",
      rule: { ...RULE, set: ruleSet, read: read.rule },
      before,
      credit: { amount: CREDIT_PAYMENT, recipient: PAYEE, recipientIs: "Veltrin's demo payer, the same Base address that paid the invoice below. Paying it keeps the demo funded.", ...credit },
      afterCredit,
      incomes: [income],
      afterIncome,
    },
    "demo",
  );
} finally {
  await server.stop();
}
