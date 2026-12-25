/**
 * Three-plans gate: one real payment quoted through the API from the selling vault, which holds XLM and almost no
 * cash, so the review offers selling, borrowing and a mix side by side. The owner pays with the mix and the real
 * worker settles it on Arbitrum Sepolia. Records every plan as reviewed, and what the chains show afterwards.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { erc20Abi, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { evmClient } from "@veltrin/chains/evm";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { assert, requireEnv } from "@veltrin/chains/util";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import { connect, LOCAL_DATABASE_URL } from "@veltrin/store/database";
import { find, history } from "@veltrin/store/transfers";
import { sign, startApi, type BuiltBody, type PaymentBody } from "./lib/api.ts";
import { record } from "./lib/evidence.ts";
import { deployedVault, RUN } from "./lib/vault.ts";
import { position as vaultPosition } from "./lib/position.ts";
import { startWorker, waitForState } from "./lib/worker.ts";

const NET = "2";
const CHOSEN = "sell_and_credit";
const SETTLE_MS = 8 * 60_000;
const chain = EVM_CHAINS["arbitrum-sepolia"];

interface PlansBody {
  id: string;
  recommended: string;
  recipientGetsAtLeast: string;
  burn: string;
  maxFee: string;
  plans: (Record<string, unknown> & { kind: string; feasible: boolean })[];
}

const databaseUrl = process.env.DATABASE_URL ?? LOCAL_DATABASE_URL;
const SELLING_VAULT = await deployedVault();
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const payee = privateKeyToAccount(keccak256(requireEnv("BASE_SECRET") as Hex)).address;

const usdcHeld = () => evmClient(chain).readContract({ address: chain.usdc, abi: erc20Abi, functionName: "balanceOf", args: [payee] });

const api = await startApi(databaseUrl, owner.publicKey());
const call = api.call;
const worker = startWorker(databaseUrl);
const sql = connect(databaseUrl);
try {
  const before = await vaultPosition(owner, SELLING_VAULT);
  const heldBefore = await usdcHeld();

  const quote = await call<PlansBody>("POST", "/quotes", { vault: SELLING_VAULT, recipient: payee, amount: NET, destination: chain.key, allowBorrow: true });
  assert(quote.status === 201, `quote: ${JSON.stringify(quote.body)}`);
  const offered = quote.body.plans.filter(({ feasible }) => feasible).map(({ kind }) => kind);
  for (const kind of ["sell", "credit", "sell_and_credit"]) assert(offered.includes(kind), `expected the ${kind} plan offered, got ${offered.join(", ")}`);

  const built = await call<BuiltBody>("POST", `/quotes/${quote.body.id}/transaction`, { plan: CHOSEN });
  assert(built.status === 201, `transaction: ${JSON.stringify(built.body)}`);
  const paid = await call<PaymentBody>("POST", "/payments", { quote: quote.body.id, transaction: sign(built.body.transaction, owner) });
  assert(paid.status === 202 && paid.body.sent === "sent", `payment: ${JSON.stringify(paid.body)}`);

  const settled = await waitForState(sql, paid.body.transfer, ["DELIVERY_CONFIRMED", "RECONCILED"], SETTLE_MS);
  const after = await vaultPosition(owner, SELLING_VAULT);
  const received = (await usdcHeld()) - heldBefore;
  const promised = parseUnits(quote.body.recipientGetsAtLeast, 6);
  assert(received >= promised, `the payee received ${received}, promised at least ${promised}`);

  const events = await history(sql, settled.id);
  const start = events[0]!.at.getTime();
  await record(
    `three-plans-${RUN}`,
    {
      vault: SELLING_VAULT,
      destination: chain.key,
      quote: quote.body.id,
      recipientGetsAtLeast: quote.body.recipientGetsAtLeast,
      burn: quote.body.burn,
      maxFee: quote.body.maxFee,
      recommended: quote.body.recommended,
      plans: quote.body.plans,
      chosen: CHOSEN,
      transfer: settled.id,
      burnTx: settled.sourceTx,
      mintTx: settled.destinationTx,
      outcome: {
        recipientGot: formatUnits(received, 6),
        cashBefore: formatUnits(before.cash, 7),
        cashAfter: formatUnits(after.cash, 7),
        debtBefore: formatUnits(before.debt, 7),
        debtAfter: formatUnits(after.debt, 7),
      },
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
