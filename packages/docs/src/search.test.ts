import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDoc } from "./markdown.ts";
import { findDocTarget, searchDocs, type FetchableDoc } from "./search.ts";

const page = (slug: string, title: string, markdown: string): FetchableDoc => {
  const { chunks, sections } = parseDoc(markdown, title);
  return { slug, title, path: `/docs/${slug}`, url: `https://veltrin.xyz/docs/${slug}`, chunks, sections };
};

const DOCS = [
  page("what-is-veltrin", "What is Veltrin", "A vault on Stellar that pays anyone.\n\n## Where it runs\n\nStellar testnet."),
  page("fees", "Fees", "What a payment costs.\n\n## Circle's fee\n\nCircle takes a fee on a fast transfer.\n\n## Network fees\n\nStellar charges a small network fee."),
  page("repay-and-withdraw", "Repay and withdraw", "Pay back debt.\n\n## Withdraw your collateral\n\nWithdrawals return XLM to your wallet."),
  page("limits", "Limits", "## Writes\n\nA burst of 6 writes, then 12 a minute.\n\n## Fees elsewhere\n\nFees. Fees. Fees. More fees."),
];

test("a section whose heading matches ranks above one that only mentions the word", () => {
  // #when someone searches for Circle's fee
  const [first] = searchDocs(DOCS, "circle fee");

  // #then the section titled for it comes first, addressed by its heading
  assert.deepEqual([first?.id, first?.path], ["fees#circles-fee", "/docs/fees#circles-fee"]);
});

test("plurals and longer forms of a word still match", () => {
  // #when someone searches for withdrawal
  const ids = searchDocs(DOCS, "withdrawal").map(({ id }) => id);

  // #then the section on withdrawing is found
  assert.ok(ids.includes("repay-and-withdraw#withdraw-your-collateral"));
});

test("a page's opening text is addressed by the page alone", () => {
  const [first] = searchDocs(DOCS, "pays anyone");
  assert.equal(first?.id, "what-is-veltrin");
});

test("an empty or stop-word query finds nothing", () => {
  assert.deepEqual([searchDocs(DOCS, "").length, searchDocs(DOCS, "   ").length], [0, 0]);
});

test("one page gives at most two results, so others get room", () => {
  // #given a page with three sections that all mention fees
  const results = searchDocs(DOCS, "fees", 10);

  // #when the results are counted per page
  const fromFees = results.filter(({ id }) => id.startsWith("fees")).length;

  // #then the fees page holds two places at most
  assert.ok(fromFees <= 2 && results.some(({ id }) => id.startsWith("limits")));
});

test("a result names its own snippet around the match", () => {
  const [first] = searchDocs(DOCS, "burst");
  assert.match(first?.snippet ?? "", /burst of 6 writes/);
});

test("an id, a path, a Markdown URL and a section all resolve, and an unknown section doesn't", () => {
  // #when each form is looked up
  const found = [
    findDocTarget(DOCS, "fees")?.doc.slug,
    findDocTarget(DOCS, "/docs/fees")?.doc.slug,
    findDocTarget(DOCS, "https://veltrin.xyz/docs/fees.md#network-fees")?.section?.heading,
    findDocTarget(DOCS, "/docs")?.doc.slug,
    findDocTarget(DOCS, "fees#nothing-here"),
  ];

  // #then each lands where it says
  assert.deepEqual(found, ["fees", "fees", "Network fees", "what-is-veltrin", undefined]);
});
