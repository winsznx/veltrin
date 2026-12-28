import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { DEMO_VAULT } from "@veltrin/chains/network";
import { buildLibrary } from "@veltrin/docs/library";
import { DOC_PAGES } from "@veltrin/docs/manifest";
import { createMcpServer, type McpSources } from "./mcp.ts";
import { RequestError } from "./payments.ts";

const VAULT = "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6";
const RECEIPT = "6a9e1c2f-0b3d-4e5f-8a7b-1c2d3e4f5a6b";

const docs = buildLibrary(
  Object.fromEntries(DOC_PAGES.map(({ slug, title }) => [slug, slug === "fees" ? "What a payment costs.\n\n## Circle's fee\n\nCircle takes a fee on a fast transfer.\n\n## Network fees\n\nStellar charges a network fee." : `About ${title}.`])),
);

const sources: McpSources = {
  docs,
  status: async () => ({ ready: true }),
  vault: async (vault) => {
    if (vault !== VAULT) throw new RequestError(404, "no vault at that address");
    return { position: { cash: 1n }, activity: [] };
  },
  receipt: async (id) => (id === RECEIPT ? { id, amount: "1.000000" } : null),
};

async function connected(): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(sources).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ error: boolean; text: string }> {
  const client = await connected();
  const { isError, content } = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const first = content[0];
  return { error: isError === true, text: first?.type === "text" ? first.text : "" };
}

test("the server offers the six read-only tools", async () => {
  // #when a client lists the tools
  const { tools } = await (await connected()).listTools();

  // #then each is there, and none says it changes anything
  assert.deepEqual(
    [tools.map(({ name }) => name).sort(), tools.every(({ annotations }) => annotations?.readOnlyHint === true)],
    [["fetch", "get_receipt", "get_status", "get_vault", "list_contracts", "search"], true],
  );
});

test("search returns sections with ids that fetch takes back", async () => {
  // #given a search for Circle's fee
  const { results } = JSON.parse((await call("search", { query: "circle fee" })).text) as { results: { id: string; url: string }[] };

  // #when the first result is fetched
  const fetched = JSON.parse((await call("fetch", { id: results[0]!.id })).text) as { url: string; text: string };

  // #then it is that section alone, with its address on the site
  assert.deepEqual([results[0]!.id, fetched.url, fetched.text.includes("Circle takes a fee") && !fetched.text.includes("network fee")], ["fees#circles-fee", "https://veltrin.xyz/docs/fees#circles-fee", true]);
});

test("fetch reads a whole page from its docs path", async () => {
  const fetched = JSON.parse((await call("fetch", { id: "/docs/fees" })).text) as { text: string };
  assert.ok(fetched.text.startsWith("# Fees\n\n> ") && fetched.text.includes("Source: https://veltrin.xyz/docs/fees"));
});

test("fetch says so when nothing matches", async () => {
  const answer = await call("fetch", { id: "fees#no-such-part" });
  assert.deepEqual([answer.error, answer.text.startsWith("No docs page or section matches")], [true, true]);
});

test("get_vault returns the position, with large numbers as strings", async () => {
  const answer = JSON.parse((await call("get_vault", { vault: VAULT })).text) as { position: { cash: string } };
  assert.equal(answer.position.cash, "1");
});

test("get_vault passes on the API's refusal for an unknown vault", async () => {
  // #given a well-formed address nobody deployed
  const unknown = `C${"A".repeat(55)}`;

  // #when it is read
  const answer = await call("get_vault", { vault: unknown });

  // #then the refusal reads as the API's does
  assert.deepEqual(answer, { error: true, text: "no vault at that address" });
});

test("get_vault refuses an address that isn't a contract before reading anything", async () => {
  const answer = await call("get_vault", { vault: "GBVANORR" });
  assert.equal(answer.error, true);
});

test("get_receipt returns a receipt and refuses an id nobody paid", async () => {
  // #when a known and an unknown id are read
  const known = JSON.parse((await call("get_receipt", { id: RECEIPT })).text) as { amount: string };
  const unknown = await call("get_receipt", { id: "00000000-0000-4000-8000-000000000000" });

  // #then the first answers and the second is refused
  assert.deepEqual([known.amount, unknown.error], ["1.000000", true]);
});

test("list_contracts names the vault code and the demo vault", async () => {
  // #when an assistant asks for the contracts
  const answer = JSON.parse((await call("list_contracts")).text) as { code: { vault: string }; stellar: { name: string; id: string }[] };

  // #then it gets the vault code's full hash and the demo vault new visitors watch
  assert.deepEqual([answer.code.vault.length, answer.stellar.find(({ name }) => name === "Demo vault")?.id], [64, DEMO_VAULT]);
});

test("get_status passes the API's status through", async () => {
  assert.deepEqual(JSON.parse((await call("get_status")).text), { ready: true });
});
