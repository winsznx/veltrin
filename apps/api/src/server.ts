import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { STELLAR } from "@veltrin/chains/network";
import { requireEnv } from "@veltrin/chains/util";
import { connect, migrate } from "@veltrin/store/database";
import { find, history } from "@veltrin/store/transfers";
import { checkReadiness } from "./health.ts";
import { RateLimiter, clientOf } from "./rate-limit.ts";
import { RequestError, createQuote, getQuote, prepareTransaction, submitPayment } from "./payments.ts";
import { receiptFor } from "./receipt.ts";
import { testnetChain } from "./testnet.ts";

const PORT = Number(process.env.PORT ?? 4000);
const RPC_URL = process.env.STELLAR_RPC_URL ?? STELLAR.rpcUrl;
const MAX_BODY_BYTES = 64 * 1024;
const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/** The random ID is what keeps a receipt private, so there is no endpoint that lists them. */
const RECEIPT_PATH = new RegExp(`^/receipts/(${UUID})$`);
const QUOTE_PATH = new RegExp(`^/quotes/(${UUID})$`);
const TRANSACTION_PATH = new RegExp(`^/quotes/(${UUID})/transaction$`);

const sql = connect(requireEnv("DATABASE_URL"));
await migrate(sql);
const chain = testnetChain(requireEnv("READ_ACCOUNT"));
/** Each POST reads or writes the chain, so one client gets a few at once and one every five seconds after. */
const posts = new RateLimiter({ burst: 6, perMinute: 12 });

type Reply = [status: number, body: unknown];

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new RequestError(415, "send JSON");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, "the body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "the body is not valid JSON");
  }
}

async function get(path: string): Promise<Reply> {
  if (path === "/health/live") return [200, { live: true }];
  if (path === "/health/ready") {
    const readiness = await checkReadiness(RPC_URL, () => sql`SELECT 1`);
    return [readiness.ready ? 200 : 503, readiness];
  }
  const quoteId = QUOTE_PATH.exec(path)?.[1];
  if (quoteId) return [200, await getQuote(sql, quoteId)];
  const id = RECEIPT_PATH.exec(path)?.[1];
  const transfer = id && (await find(sql, id));
  return transfer ? [200, receiptFor(transfer, await history(sql, id))] : [404, { error: "not found" }];
}

async function post(path: string, request: IncomingMessage): Promise<Reply> {
  if (path === "/quotes") return [201, await createQuote(sql, chain, await readJson(request))];
  if (path === "/payments") return [202, await submitPayment(sql, chain, await readJson(request))];
  const quoteId = TRANSACTION_PATH.exec(path)?.[1];
  if (quoteId) return [201, await prepareTransaction(sql, chain, quoteId, await readJson(request))];
  return [404, { error: "not found" }];
}

const server = createServer(async (request, response) => {
  const path = request.url ?? "/";
  try {
    if (request.method === "GET") return send(response, ...(await get(path)));
    if (request.method === "POST") {
      const wait = posts.take(clientOf(request));
      if (wait > 0) {
        response.setHeader("retry-after", String(wait));
        return send(response, 429, { error: `too many requests. Try again in ${wait} seconds` });
      }
      return send(response, ...(await post(path, request)));
    }
    send(response, 405, { error: "method not allowed" });
  } catch (error) {
    if (error instanceof RequestError) return send(response, error.status, { error: error.message });
    console.error(error);
    send(response, 500, { error: "internal error" });
  }
});

server.listen(PORT, () => console.log(`api listening on ${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void sql.end()));
}
