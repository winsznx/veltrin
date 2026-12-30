import type { IncomingMessage, ServerResponse } from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { McpServer, createMcpHandler, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { BLEND_POOL, COLLECTION_WASM, DEMO_VAULT, SOROSWAP, STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { isPreflightBusy } from "@veltrin/chains/util";
import { absoluteLinks, docAsMarkdown, type Doc } from "@veltrin/docs/library";
import { MAX_QUERY_LENGTH, findDocTarget, searchDocs } from "@veltrin/docs/search";
import { RequestError } from "./payments.ts";

/** What the tools read. The server passes its own cached readers, so the MCP never reads the chain more often than the API does. */
export interface McpSources {
  docs: readonly Doc[];
  status: () => Promise<unknown>;
  vault: (vault: string) => Promise<{ position: unknown; activity: unknown }>;
  receipt: (id: string) => Promise<unknown>;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const;
const CONTRACT = /^C[A-Z2-7]{55}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const json = (value: unknown): string => JSON.stringify(value, (_, item) => (typeof item === "bigint" ? item.toString() : item), 2);
const result = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: json(value) }] });
const refusal = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: message }] });

/** A refusal the API would give reads the same here. Anything else is a fault, which the SDK reports as one. */
async function answer(read: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return result(await read());
  } catch (error) {
    if (error instanceof RequestError) return refusal(error.message);
    if (isPreflightBusy(error)) return refusal("Stellar's RPC is busy. Try again in a few seconds");
    throw error;
  }
}

/** Every contract Veltrin deploys or calls, with where to read it. */
export function contracts(): unknown {
  const stellar = (name: string, id: string) => ({ name, network: "Stellar testnet", id, url: `https://stellar.expert/explorer/testnet/contract/${id}` });
  return {
    code: { vault: VAULT_WASM, collection: COLLECTION_WASM },
    stellar: [
      stellar("Demo vault", DEMO_VAULT),
      stellar("Blend v2.1 pool, from Blend's official v2.1 factory", BLEND_POOL),
      stellar("USDC", STELLAR.usdc),
      stellar("XLM", STELLAR.xlm),
      stellar("CCTP token messenger", STELLAR.messenger),
      stellar("CCTP message transmitter", STELLAR.transmitter),
      stellar("CCTP forwarder", STELLAR.forwarder),
      stellar("Soroswap router", SOROSWAP.router),
      stellar("Soroswap XLM and USDC pair", SOROSWAP.xlmUsdcPair),
    ],
    evm: Object.values(EVM_CHAINS).map(({ name, chainId, domain, usdc, messenger, transmitter, explorer, proof }) => ({
      network: name,
      chainId,
      cctpDomain: domain,
      payouts: proof.payout !== null,
      income: proof.income !== null,
      usdc: `${explorer}/address/${usdc}`,
      messenger: `${explorer}/address/${messenger}`,
      transmitter: `${explorer}/address/${transmitter}`,
    })),
  };
}

export function createMcpServer(sources: McpSources): McpServer {
  const server = new McpServer({ name: "veltrin", title: "Veltrin", version: "0.1.0", websiteUrl: "https://veltrin.xyz/docs/ai-assistants" });

  server.registerTool(
    "search",
    {
      title: "Search the docs",
      description: "Search Veltrin's docs. Returns the best matching sections, each with an id to pass to fetch.",
      inputSchema: z.object({ query: z.string().min(1).max(MAX_QUERY_LENGTH).describe("Words to look for, such as 'repay a loan' or 'demo payer limit'") }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    async ({ query }) => result({ results: searchDocs(sources.docs, query, 8).map(({ id, title, url, snippet }) => ({ id, title, url, snippet })) }),
  );

  server.registerTool(
    "fetch",
    {
      title: "Read a docs page",
      description: "Read one docs page or one section of it as Markdown. Takes an id from search, a docs path such as /docs/fees, or a URL, with #section to read only that part.",
      inputSchema: z.object({ id: z.string().min(1).max(300).describe("A search result id, such as 'fees#circles-fee', or a docs path or URL") }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    async ({ id }) => {
      const target = findDocTarget(sources.docs, id);
      if (!target) return refusal(`No docs page or section matches "${id}". Search first, then pass a result's id.`);
      const { doc, section } = target;
      if (!section) return result({ id: doc.slug, title: doc.title, url: doc.url, text: docAsMarkdown(doc) });
      const url = `${doc.url}#${section.id}`;
      const text = `# ${doc.title}: ${section.heading}\n\nSource: ${url}\n\n${absoluteLinks(section.markdown)}\n`;
      return result({ id: `${doc.slug}#${section.id}`, title: `${doc.title}: ${section.heading}`, url, text });
    },
  );

  server.registerTool(
    "get_status",
    {
      title: "Check Veltrin's status",
      description: "Whether the API, its database, Stellar's RPC and the settlement worker answer now, and what the demo payer has left today.",
      annotations: { ...READ_ONLY, idempotentHint: false, openWorldHint: true },
    },
    () => answer(sources.status),
  );

  server.registerTool(
    "get_vault",
    {
      title: "Read a vault",
      description: `A vault's position on Stellar testnet (cash, collateral, debt, credit, health and its income rule) and its recent payments in and out. The demo vault is ${DEMO_VAULT}.`,
      inputSchema: z.object({ vault: z.string().regex(CONTRACT, "a vault is a Stellar contract address: C and 55 more letters or digits").describe("The vault's contract address") }),
      annotations: { ...READ_ONLY, idempotentHint: false, openWorldHint: true },
    },
    ({ vault }) => answer(() => sources.vault(vault)),
  );

  server.registerTool(
    "get_receipt",
    {
      title: "Read a receipt",
      description: "A payment's receipt: the amount, where it went, its timeline, and the transaction hash on each chain to check it with.",
      inputSchema: z.object({ id: z.string().regex(UUID, "a payment id is a UUID, as in /receipt/<id>").describe("The payment's id") }),
      annotations: { ...READ_ONLY, idempotentHint: false, openWorldHint: true },
    },
    async ({ id }) => {
      const receipt = await sources.receipt(id);
      return receipt === null ? refusal("No payment has this id. Check it against the receipt's address.") : result(receipt);
    },
  );

  server.registerTool(
    "list_contracts",
    {
      title: "List the contracts",
      description: "The code hashes of the vault and collection contracts, and every contract Veltrin calls on Stellar and the EVM testnets, with explorer links.",
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    async () => result(contracts()),
  );

  return server;
}

const rpcError = (response: ServerResponse, status: number, code: number, message: string): void => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
};

/** Nothing here ever changes, so a client that subscribes to changes only holds a connection open. */
const MAX_SUBSCRIPTIONS = 32;

/** Every request header an MCP client may send, for a browser's preflight. The last two mirror the body since revision 2026-07-28. */
export const MCP_REQUEST_HEADERS = "content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id, mcp-method, mcp-name";

/**
 * Answers MCP requests over Streamable HTTP, stateless: a fresh server per request, so nothing is kept
 * between calls. It speaks revision 2026-07-28 and, to clients that still open with `initialize`, the
 * ones before it.
 */
export function mcpHandler(sources: McpSources): (request: IncomingMessage, response: ServerResponse, body: unknown) => Promise<void> {
  const answer = toNodeHandler(createMcpHandler(() => createMcpServer(sources), { responseMode: "json", maxSubscriptions: MAX_SUBSCRIPTIONS, onerror: (error) => console.error("mcp", error.message) }));
  return async (request, response, body) => {
    if (request.method !== "POST") {
      response.setHeader("allow", "POST, OPTIONS");
      return rpcError(response, 405, -32000, "This server is stateless: send each request as a POST");
    }
    await answer(request, response, body);
  };
}

export { rpcError };
