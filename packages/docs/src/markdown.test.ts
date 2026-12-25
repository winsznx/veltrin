import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDoc, slugifyHeading } from "./markdown.ts";

test("headings get GitHub-style ids, and a repeated heading gets a numbered one", () => {
  // #given a page whose second and third sections share a heading
  const doc = parseDoc("Intro.\n\n## Pay someone\n\nText.\n\n## Before you sign\n\nA.\n\n### Before you sign\n\nB.", "Pay");

  // #when its headings are read
  const ids = doc.headings.map(({ id }) => id);

  // #then each id is the slug, numbered after the first
  assert.deepEqual(ids, ["pay-someone", "before-you-sign", "before-you-sign-1"]);
});

test("a heading's punctuation is dropped from its slug", () => {
  assert.equal(slugifyHeading("What's a quote, and why two minutes?"), "whats-a-quote-and-why-two-minutes");
});

test("external links open in a new tab and the site's own don't", () => {
  // #given a link to an explorer and one to another docs page
  const { html } = parseDoc("[tx](https://stellar.expert/explorer/testnet/tx/abc) and [fees](/docs/fees).", "Links");

  // #when it renders
  const external = html.includes('href="https://stellar.expert/explorer/testnet/tx/abc" target="_blank" rel="noopener noreferrer"');
  const internal = html.includes('<a href="/docs/fees">fees</a>');

  // #then only the explorer link leaves the site
  assert.deepEqual([external, internal], [true, true]);
});

test("tables and code scroll in their own box, notes become asides, and raw HTML is escaped", () => {
  // #given a page with a table, a code block, a note and an HTML tag
  const { html } = parseDoc("| A | B |\n|---|---|\n| 1 | 2 |\n\n```sh\ncurl -s x\n```\n\n> Testnet only.\n\n<script>alert(1)</script>", "Kinds");

  // #when it renders
  const shapes = [html.includes('<div class="doc-table"'), html.includes('<pre class="doc-code" tabindex="0" data-lang="sh">'), html.includes('<aside class="doc-note">'), html.includes("&lt;script&gt;")];

  // #then each takes its own shape
  assert.deepEqual(shapes, [true, true, true, true]);
});

test("a script link is rendered as plain text", () => {
  const { html } = parseDoc("[click](javascript:alert(1))", "Unsafe");
  assert.equal(html.includes("javascript:"), false);
});

test("search chunks follow the headings, with the opening text under the page title", () => {
  // #given a page with an opening paragraph and two sections
  const doc = parseDoc("Opening words.\n\n## First\n\nOne.\n\n### Inner\n\nTwo.", "Page");

  // #when it is split for search
  const chunks = doc.chunks.map(({ id, heading, text }) => [id, heading, text]);

  // #then each heading starts its own chunk
  assert.deepEqual(chunks, [["", "Page", "Opening words."], ["first", "First", "One."], ["inner", "Inner", "Two."]]);
});

test("a section holds its subsections, for fetching one part of a page", () => {
  // #given a section with a subsection under it and a sibling after
  const doc = parseDoc("## Outer\n\nA.\n\n### Inner\n\nB.\n\n## Next\n\nC.", "Page");

  // #when the outer section is read
  const outer = doc.sections.find(({ id }) => id === "outer");

  // #then it runs to the next heading of its own depth
  assert.equal(outer?.markdown, "A.\n\n### Inner\n\nB.");
});

test("code and table text is searchable", () => {
  const { text } = parseDoc("| Route | Does |\n|---|---|\n| GET /status | Readiness |\n\n```sh\ncurl -s https://api.veltrin.xyz/status\n```", "API");
  assert.ok(text.includes("GET /status | Readiness") && text.includes("curl -s https://api.veltrin.xyz/status"));
});
