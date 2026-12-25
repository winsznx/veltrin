/**
 * Puts the demo vault in a live state with real testnet transactions: cash in the vault, a debt from
 * a payment made on credit, income from Base that repaid part of it, and one payment caught in flight.
 * Records every hash and a snapshot of the vault while the last payment is crossing.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { encodeFunctionData, erc20Abi, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { invoiceId, openCollection } from "@veltrin/chains/collection";
import { sendPayingGasInUsdc } from "@veltrin/chains/gasless";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { payCollection } from "@veltrin/chains/payment";
import { arg, invoke } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import type { State } from "@veltrin/domain/transfer";
import { formatUnits } from "@veltrin/domain/units";
import { connect } from "@veltrin/store/database";
import { LOCAL_DATABASE_URL } from "@veltrin/store/database";
import { find, register } from "@veltrin/store/transfers";
import { sign, startApi, type BuiltBody, type PaymentBody, type QuoteBody } from "../gates/lib/api.ts";
import { record } from "../gates/lib/evidence.ts";
import { deployedVault, RUN } from "../gates/lib/vault.ts";
import { position } from "../gates/lib/position.ts";
import { startWorker, waitForState } from "../gates/lib/worker.ts";

const CASH = 40_0000000n;
const CREDIT_PAYMENT = "25";
/** Six decimals: what the payer sends from Base. */
const INCOME = 10_000_000n;
const IN_FLIGHT = "5";
/** What the Base payer needs for the income plus the gas it pays in USDC. */
const PAYER_NEEDS = 11_000_000n;
const SETTLE_MS = 6 * 60_000;

const databaseUrl = process.env.DATABASE_URL ?? LOCAL_DATABASE_URL;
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

const api = await startApi(databaseUrl, owner.publicKey());
const worker = startWorker(databaseUrl);
const sql = connect(databaseUrl);

/** Quotes, signs as the owner and pays one payment to the Base payee. Returns its transfer. */
async function pay(amount: string, objective: string, plan: string) {
  const quote = await api.call<QuoteBody>("POST", "/quotes", { vault, recipient: payee, amount, allowBorrow: true, objective });
  assert(quote.status === 201, `quote: ${JSON.stringify(quote.body)}`);
  const built = await api.call<BuiltBody>("POST", `/quotes/${quote.body.id}/transaction`, { plan });
  assert(built.status === 201, `transaction: ${JSON.stringify(built.body)}`);
  const paid = await api.call<PaymentBody>("POST", "/payments", { quote: quote.body.id, transaction: sign(built.body.transaction, owner) });
  assert(paid.status === 202 && paid.body.sent === "sent", `payment: ${JSON.stringify(paid.body)}`);
  return paid.body.transfer as string;
}

async function settled(id: string, states: State[] = ["RECONCILED"]) {
  const transfer = await waitForState(sql, id, states, SETTLE_MS);
  return { transfer: id, state: transfer.state, source: transfer.sourceTx, destination: transfer.destinationTx, allocation: transfer.allocationTx };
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
  const invoice = invoiceId(`demo-income-${Date.now()}`);
  const { address } = await openCollection(owner, vault, invoice);
  const sourceTx = await payCollection(baseKey, INCOME, address, "fast");
  const incoming = await register(sql, {
    direction: "in",
    speed: "fast",
    sourceDomain: BASE_SEPOLIA.domain,
    destinationDomain: STELLAR.domain,
    sourceTx,
    sourceValidUntil: null,
    vault,
    recipient: address,
    invoice,
    amount: null,
  });
  const income = { ...(await settled(incoming.id)), split: (await find(sql, incoming.id))!.allocation };
  const afterIncome = await snapshot();

  const flying = await pay(IN_FLIGHT, "lowest_cost", "cash");
  const caught = await settled(flying, ["ATTESTATION_PENDING", "ATTESTED"]);
  const inFlight = { ...(await snapshot()), inTransit: formatUnits((await find(sql, flying))!.amount!, 6), state: caught.state, at: new Date().toISOString() };
  const landed = await settled(flying);
  const after = await snapshot();

  await record(
    `fund-vault-${RUN}`,
    { unit: "USDC", before, deposit, credit: { amount: CREDIT_PAYMENT, ...credit }, afterCredit, income: { amount: formatUnits(INCOME, 6), ...income }, afterIncome, inFlight, landed: { amount: IN_FLIGHT, ...landed }, after },
    "demo",
  );
} finally {
  await worker.stop();
  await api.stop();
  await sql.end();
}
