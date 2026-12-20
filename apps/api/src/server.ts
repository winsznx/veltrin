import { createServer, type ServerResponse } from "node:http";
import { STELLAR } from "@veltrin/chains/network";
import { requireEnv } from "@veltrin/chains/util";
import { connect, migrate } from "@veltrin/store/database";
import { find, history } from "@veltrin/store/transfers";
import { checkReadiness } from "./health.ts";
import { receiptFor } from "./receipt.ts";

const PORT = Number(process.env.PORT ?? 4000);
const RPC_URL = process.env.STELLAR_RPC_URL ?? STELLAR.rpcUrl;
/** The random ID is what keeps a receipt private, so there is no endpoint that lists them. */
const RECEIPT_PATH = /^\/receipts\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

const sql = connect(requireEnv("DATABASE_URL"));
await migrate(sql);

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function route(path: string): Promise<[status: number, body: unknown]> {
  if (path === "/health/live") return [200, { live: true }];
  if (path === "/health/ready") {
    const readiness = await checkReadiness(RPC_URL, () => sql`SELECT 1`);
    return [readiness.ready ? 200 : 503, readiness];
  }
  const id = RECEIPT_PATH.exec(path)?.[1];
  const transfer = id && (await find(sql, id));
  return transfer ? [200, receiptFor(transfer, await history(sql, id))] : [404, { error: "not found" }];
}

const server = createServer(async (request, response) => {
  if (request.method !== "GET") return send(response, 405, { error: "method not allowed" });
  try {
    send(response, ...(await route(request.url ?? "/")));
  } catch (error) {
    console.error(error);
    send(response, 500, { error: "internal error" });
  }
});

server.listen(PORT, () => console.log(`api listening on ${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void sql.end()));
}
