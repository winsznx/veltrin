/**
 * Puts the demo vault in a live state with real testnet transactions: cash in the vault, a debt from
 * a payment made on credit, invoices paid from Base and from Arbitrum whose income the owner's rule
 * split, and one payment caught in flight. Records every hash and a snapshot of the vault while the
 * last payment is crossing.
 *
 * With VELTRIN_API set, every step goes through that API as the web app's would, so the runs show
 * in the demo's activity.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { encodeFunctionData, erc20Abi, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { sendPayingGasInUsdc } from "@veltrin/chains/gasless";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { payInvoice } from "@veltrin/chains/payment";
import { EVM_CHAINS, inboundSpeed, type EvmChain } from "@veltrin/chains/registry";
import { arg, invoke } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import type { State } from "@veltrin/domain/transfer";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import { sign, type BuiltBody, type PaymentBody, type QuoteBody } from "../gates/lib/api.ts";
import { backend } from "../gates/lib/backend.ts";
import { record } from "../gates/lib/evidence.ts";
import { deployedVault, RUN } from "../gates/lib/vault.ts";
import { position } from "../gates/lib/position.ts";

const CASH = 40_0000000n;
const CREDIT_PAYMENT = "25";
/** What each invoice asks for. The payer sends that plus the fast transfer's fee. */
const INVOICES = [
  { chain: EVM_CHAINS["base-sepolia"], title: "Brand refresh, first milestone", amount: "10" },
  { chain: EVM_CHAINS["arbitrum-sepolia"], title: "Copy review", amount: "1.5" },
];
const IN_FLIGHT = "5";
/** What the Base payer needs for its invoice plus the fee and the gas it pays in USDC. */
const PAYER_NEEDS = 11_000_000n;
const DAYS = 86_400_000;
const SETTLE_MS = 6 * 60_000;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const vault = await deployedVault();
const baseKey = requireEnv("BASE_SECRET") as Hex;
const basePayer = privateKeyToAccount(baseKey).address;
const payeeKey = keccak256(baseKey);
const payee = privateKeyToAccount(payeeKey).address;

const stellar = (units: bigint) => formatUnits(units, 7);
const snapshot = async () => {
  const { cash, reserve, debt, health, credit } = await position(owner, vault);
  return { cash: stellar(cash), reserve: stellar(reserve), debt: stellar(debt), credit: stellar(credit), health: health === null ? null : stellar(health) };
};

const server = await backend(owner.publicKey());

/** Quotes, signs as the owner and pays one payment to the Base payee. Returns its transfer. */
async function pay(amount: string, objective: string, plan: string) {
  const quote = await server.call<QuoteBody>("POST", "/quotes", { vault, recipient: payee, amount, allowBorrow: true, objective });
  assert(quote.status === 201, `quote: ${JSON.stringify(quote.body)}`);
  const built = await server.call<BuiltBody>("POST", `/quotes/${quote.body.id}/transaction`, { plan });
  assert(built.status === 201, `transaction: ${JSON.stringify(built.body)}`);
  const paid = await server.call<PaymentBody>("POST", "/payments", { quote: quote.body.id, transaction: sign(built.body.transaction, owner) });
  assert(paid.status === 202 && paid.body.sent === "sent", `payment: ${JSON.stringify(paid.body)}`);
  return paid.body.transfer as string;
}

async function settled(id: string, states: State[] = ["RECONCILED"]) {
  const transfer = await server.waitFor(id, states, SETTLE_MS);
  return { transfer: id, state: transfer.state, source: transfer.sourceTx, destination: transfer.destinationTx, allocation: transfer.allocationTx, split: transfer.allocation };
}

/** Makes an invoice as the owner would, opens its address with the owner's signature, and pays it from `source`. */
async function paidInvoice(source: EvmChain, title: string, amount: string) {
  const dueOn = new Date(Date.now() + 14 * DAYS).toISOString().slice(0, 10);
  const made = await server.call<{ invoice: { id: string; collection: string }; open: { transaction: string } }>("POST", "/invoices", { vault, title, amount, dueOn });
  assert(made.status === 201, `invoice: ${JSON.stringify(made.body)}`);
  const { invoice, open } = made.body;
  const opened = await server.call<{ hash: string; confirmed: boolean }>("POST", "/transactions", { transaction: sign(open.transaction, owner) });
  assert(opened.status === 200, `open: ${JSON.stringify(opened.body)}`);
  const sourceTx = await payInvoice(baseKey, parseUnits(amount, 6), invoice.collection, inboundSpeed(source), source);
  for (let attempt = 0; ; attempt += 1) {
    const reported = await server.call<{ transfer: string }>("POST", `/invoices/${invoice.id}/payments`, { chain: source.key, sourceTx });
    if (reported.status === 202) return { invoice: invoice.id, title, amount, chain: source.key, opened: opened.body.hash, ...(await settled(reported.body.transfer)) };
    assert(reported.status === 409 && attempt < 10, `payment report: ${JSON.stringify(reported.body)}`);
    await sleep(3_000);
  }
}

try {
  const before = await snapshot();

  const { cash } = await position(owner, vault);
  let deposit = null;
  if (cash < CASH) {
    const topUp = await invoke(owner, {
      contract: STELLAR.usdc,
      method: "transfer",
      args: [arg.address(owner.publicKey()), arg.address(vault), arg.i128(CASH - cash)],
    });
    assert(topUp.status === "SUCCESS", `${topUp.hash} failed`);
    deposit = { amount: stellar(CASH - cash), hash: topUp.hash };
  }

  const credit = await settled(await pay(CREDIT_PAYMENT, "keep_cash", "credit"));
  const afterCredit = await snapshot();

  const held = await baseUsdcBalance(basePayer);
  if (held < PAYER_NEEDS) {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [basePayer, PAYER_NEEDS - held] });
    await sendPayingGasInUsdc(payeeKey, [{ to: BASE_SEPOLIA.usdc, data }]);
  }
  const incomes = [];
  for (const { chain, title, amount } of INVOICES) incomes.push(await paidInvoice(chain, title, amount));
  const afterIncome = await snapshot();

  const flying = await pay(IN_FLIGHT, "lowest_cost", "cash");
  const caught = await settled(flying, ["ATTESTATION_PENDING", "ATTESTED"]);
  const inFlight = { ...(await snapshot()), inTransit: (await server.call<{ sent: string | null }>("GET", `/receipts/${flying}`)).body.sent, state: caught.state, at: new Date().toISOString() };
  const landed = await settled(flying);
  const after = await snapshot();

  await record(
    `fund-vault-${RUN}`,
    { unit: "USDC", before, deposit, credit: { amount: CREDIT_PAYMENT, ...credit }, afterCredit, incomes, afterIncome, inFlight, landed: { amount: IN_FLIGHT, ...landed }, after, api: server.api },
    "demo",
  );
} finally {
  await server.stop();
}
