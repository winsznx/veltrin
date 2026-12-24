/**
 * Payment gate: a quote through the real API, signed by the owner as a wallet would, settled by the real worker.
 * Compares what the review promised with what the chains show afterwards.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { readPool, readPositions } from "@veltrin/chains/blend";
import { BLEND_POOL, STELLAR } from "@veltrin/chains/network";
import { vaultRead } from "@veltrin/chains/vault";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { accrueAll, debtIn, health } from "@veltrin/domain/blend";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import { connect } from "@veltrin/store/database";
import { LOCAL_DATABASE_URL } from "@veltrin/store/testing";
import { find, history } from "@veltrin/store/transfers";
import { record } from "./lib/evidence.ts";
import { startWorker, waitForState } from "./lib/worker.ts";

const SERVER = fileURLToPath(new URL("../../apps/api/src/server.ts", import.meta.url));
const PORT = await freePort();
const API = `http://127.0.0.1:${PORT}`;
const NET = "0.5";
const SETTLE_MS = 6 * 60_000;

const databaseUrl = process.env.DATABASE_URL ?? LOCAL_DATABASE_URL;
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("PAYER_SECRET"));
const vault = requireEnv("VAULT_ID");
const reader = owner.publicKey();
/** The same payee as the settlement gate: not the relayer, so gas never blurs what it received. */
const payee = privateKeyToAccount(keccak256(requireEnv("BASE_SECRET") as Hex)).address;

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}

interface Reply {
  status: number;
  body: Record<string, any>; // JSON from our own API, checked field by field below.
}

async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

function startApi() {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(PORT), READ_ACCOUNT: reader },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const orphan = () => child.kill("SIGKILL");
  process.once("exit", orphan);
  return async () => {
    process.off("exit", orphan);
    if (child.exitCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  };
}

async function waitForApi() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const ready = await fetch(`${API}/health/live`).then((response) => response.ok, () => false);
    if (ready) return;
    await sleep(200);
  }
  throw new Error("the API did not start");
}

const sign = (xdr: string, key: Keypair) => {
  const transaction = TransactionBuilder.fromXDR(xdr, STELLAR.passphrase);
  transaction.sign(key);
  return transaction.toXDR();
};

/** The vault's position as the pool sees it now, in the units the review used. */
async function position() {
  const [reading, positions, cash] = await Promise.all([
    readPool(reader, BLEND_POOL),
    readPositions(reader, BLEND_POOL, vault),
    vaultRead<bigint>(owner, vault, "cash"),
  ]);
  const pool = accrueAll(reading.pool, BigInt(reading.ledgerTime));
  return { cash, debt: debtIn(pool, positions, STELLAR.usdc), health: health(pool, positions).factor };
}

const stopApi = startApi();
const worker = startWorker(databaseUrl);
const sql = connect(databaseUrl);
try {
  await waitForApi();
  const before = await position();
  const heldBefore = await baseUsdcBalance(payee);

  const quote = await call("POST", "/quotes", { vault, recipient: payee, amount: NET, allowBorrow: true, objective: "keep_cash" });
  assert(quote.status === 201, `quote: ${JSON.stringify(quote.body)}`);
  const plan = quote.body.plans.find(({ kind }: { kind: string }) => kind === quote.body.recommended);
  assert(plan?.feasible && plan.kind === "credit", `expected a credit plan, got ${JSON.stringify(quote.body.plans)}`);

  const built = await call("POST", `/quotes/${quote.body.id}/transaction`, { plan: plan.kind });
  assert(built.status === 201, `transaction: ${JSON.stringify(built.body)}`);

  const forged = await call("POST", "/payments", { quote: quote.body.id, transaction: sign(built.body.transaction, stranger) });
  assert(forged.status === 422, `a stranger's signature got ${forged.status}`);

  const signed = sign(built.body.transaction, owner);
  const paid = await call("POST", "/payments", { quote: quote.body.id, transaction: signed });
  assert(paid.status === 202 && paid.body.sent === "sent", `payment: ${JSON.stringify(paid.body)}`);
  const replayed = await call("POST", "/payments", { quote: quote.body.id, transaction: signed });
  assert(replayed.status === 409, `a second payment got ${replayed.status}`);

  const settled = await waitForState(sql, paid.body.transfer, ["RECONCILED"], SETTLE_MS);
  const after = await position();
  const received = (await baseUsdcBalance(payee)) - heldBefore;
  const promised = parseUnits(quote.body.recipientGetsAtLeast, 6);
  const borrowed = parseUnits(plan.borrowed, 7);
  const debtAdded = after.debt - before.debt;
  assert(received >= promised, `the payee received ${received}, promised at least ${promised}`);
  assert(settled.delivered === received, `the worker recorded ${settled.delivered}, the payee received ${received}`);
  assert(after.cash === before.cash, "a credit payment changed the vault's cash");
  // Debt rounds up when borrowed and grows with interest, so it may exceed the borrow by a few units, never fall short.
  assert(debtAdded >= borrowed && debtAdded - borrowed < 1_000n, `debt rose by ${debtAdded}, the plan borrowed ${borrowed}`);

  const events = await history(sql, settled.id);
  const start = events[0]!.at.getTime();
  await record(
    "payment-from-credit",
    {
      quote: quote.body.id,
      transfer: settled.id,
      burn: settled.sourceTx,
      mint: settled.destinationTx,
      refused: { strangersSignature: forged.body.error, secondPayment: replayed.body.error },
      review: {
        recipientGetsAtLeast: quote.body.recipientGetsAtLeast,
        burn: quote.body.burn,
        maxFee: quote.body.maxFee,
        borrowed: plan.borrowed,
        debtBefore: plan.debtBefore,
        debtAfter: plan.debtAfter,
        healthBefore: plan.healthBefore,
        healthAfter: plan.healthAfter,
        prices: quote.body.prices,
      },
      outcome: {
        recipientGot: formatUnits(received, 6),
        cashBefore: formatUnits(before.cash, 7),
        cashAfter: formatUnits(after.cash, 7),
        debtBefore: formatUnits(before.debt, 7),
        debtAfter: formatUnits(after.debt, 7),
        healthBefore: before.health === null ? null : formatUnits(before.health, 7),
        healthAfter: after.health === null ? null : formatUnits(after.health, 7),
      },
      timeline: events.map(({ to, at }) => ({ state: to, atMs: at.getTime() - start })),
      state: (await find(sql, settled.id))!.state,
    },
    "payments",
  );
} finally {
  await worker.stop();
  await stopApi();
  await sql.end();
}
