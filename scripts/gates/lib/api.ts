import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { sleep } from "@veltrin/chains/util";

const SERVER = fileURLToPath(new URL("../../../apps/api/src/server.ts", import.meta.url));

/** What the API answered. Callers check the status before they read a success field. */
export interface Reply<T> {
  status: number;
  body: T & { error?: string };
}

export interface QuoteBody {
  id: string;
  recommended: string;
  plans: { kind: string; feasible: boolean; borrowed: string; debtBefore: string; debtAfter: string; healthBefore: string | null; healthAfter: string | null }[];
  recipientGetsAtLeast: string;
  burn: string;
  maxFee: string;
  prices: unknown;
}

export interface BuiltBody {
  transaction: string;
}

export interface PaymentBody {
  sent: string;
  transfer: string;
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}

/** Runs the real API as its own process on a free port. It never outlives this one. */
export async function startApi(databaseUrl: string, readAccount: string) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(port), READ_ACCOUNT: readAccount },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const orphan = () => child.kill("SIGKILL");
  process.once("exit", orphan);

  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(`${base}/health/live`).then((response) => response.ok, () => false)) break;
    if (attempt === 50) throw new Error("the API did not start");
    await sleep(200);
  }

  return {
    async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply<T>> {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const reply: T & { error?: string } = await response.json();
      return { status: response.status, body: reply };
    },
    async stop() {
      process.off("exit", orphan);
      if (child.exitCode !== null) return;
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    },
  };
}

/** Signs a transaction the API built, the way the owner's wallet would. */
export function sign(xdr: string, key: Keypair): string {
  const transaction = TransactionBuilder.fromXDR(xdr, STELLAR.passphrase);
  transaction.sign(key);
  return transaction.toXDR();
}
