import { createServer, type ServerResponse } from "node:http";
import { checkReadiness } from "./health.ts";

const PORT = Number(process.env.PORT ?? 4000);
const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  if (request.method !== "GET") return send(response, 405, { error: "method not allowed" });
  if (request.url === "/health/live") return send(response, 200, { live: true });
  if (request.url === "/health/ready") {
    const readiness = await checkReadiness(RPC_URL);
    return send(response, readiness.ready ? 200 : 503, readiness);
  }
  return send(response, 404, { error: "not found" });
});

server.listen(PORT, () => console.log(`api listening on ${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.close());
