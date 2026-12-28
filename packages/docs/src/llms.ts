import { docAsMarkdown, type Doc } from "./library.ts";
import { API_URL, DOC_SECTIONS, MCP_URL, SITE_URL } from "./manifest.ts";

export const PRODUCT_SUMMARY =
  "Veltrin is a vault on Stellar testnet that pays anyone in USDC on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy through Circle's CCTP, funded from cash, by selling XLM on Soroswap, or by borrowing USDC from a Blend pool against it. Each payment you get through an invoice is split by your own rule between repaying that debt, a reserve and your wallet. Testnet only: no real money moves.";

export const markdownPath = (slug: string): string => `/docs/${slug}.md`;
export const markdownUrl = (slug: string): string => `${SITE_URL}${markdownPath(slug)}`;

/** The llms.txt index described at https://llmstxt.org: a title, a summary, then one linked list per docs section. */
export function buildLlmsTxt(docs: readonly Doc[]): string {
  const bySlug = new Map(docs.map((doc) => [doc.slug, doc]));
  const sections = DOC_SECTIONS.map(({ title, pages }) => {
    const lines = pages.flatMap(({ slug }) => {
      const doc = bySlug.get(slug);
      return doc ? [`- [${doc.title}](${markdownUrl(doc.slug)}): ${doc.description}`] : [];
    });
    return `## ${title}\n\n${lines.join("\n")}`;
  });
  return `${[
    "# Veltrin",
    `> ${PRODUCT_SUMMARY}`,
    `Every page below is plain Markdown. The same docs are on the web at ${SITE_URL}/docs, all in one file at ${SITE_URL}/llms-full.txt, and searchable through Veltrin's MCP server at ${MCP_URL} (Streamable HTTP, no sign-in, read only, tools: search, fetch, get_status, get_vault, get_receipt, list_contracts). The public API is at ${API_URL}.`,
    ...sections,
    `## Optional\n\n- [All docs in one file](${SITE_URL}/llms-full.txt): every page above, one after another\n- [Live status](${API_URL}/status): the API, its database, Stellar's RPC, the worker and the demo payer, as JSON`,
  ].join("\n\n")}\n`;
}

export function buildLlmsFullTxt(docs: readonly Doc[]): string {
  return [`# Veltrin documentation\n\n> ${PRODUCT_SUMMARY}\n`, ...docs.map(docAsMarkdown)].join("\n---\n\n");
}
