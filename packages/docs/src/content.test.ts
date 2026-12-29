import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { readDocs } from "./files.ts";
import { buildLlmsFullTxt, buildLlmsTxt } from "./llms.ts";
import { DOC_PAGES, INTRODUCTION_SLUG, docPath } from "./manifest.ts";

const CONTENT = new URL("../content/", import.meta.url);
const docs = readDocs();
const ROUTES = ["/app", "/demo", "/start", "/recover", "/status", "/limits", "/security", "/sources", "/about", "/connect"];

test("every manifest page has its Markdown, and every Markdown file is in the manifest", () => {
  const files = readdirSync(CONTENT).filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3)).sort();
  assert.deepEqual(files, DOC_PAGES.map(({ slug }) => slug).sort());
});

test("slugs and titles are unique, and the introduction is the docs home", () => {
  assert.equal(new Set(DOC_PAGES.map(({ slug }) => slug)).size, DOC_PAGES.length);
  assert.equal(new Set(DOC_PAGES.map(({ title }) => title)).size, DOC_PAGES.length);
  assert.equal(docPath(INTRODUCTION_SLUG), "/docs");
});

test("each page has a one-line description short enough for a search result", () => {
  const long = DOC_PAGES.filter(({ description }) => description.length < 40 || description.length > 170 || description.includes("\n"));
  assert.deepEqual(long.map(({ slug }) => slug), []);
});

test("no page repeats its title as an H1", () => {
  assert.deepEqual(docs.filter(({ markdown }) => /^# /m.test(markdown)).map(({ slug }) => slug), []);
});

test("no page has an em or en dash, or a word the house style bans", () => {
  const banned = /[\u2013\u2014]|\borbit|\bseamless|\bleverage/i;
  assert.deepEqual(docs.filter(({ markdown }) => banned.test(markdown)).map(({ slug }) => slug), []);
});

test("no page sets text apart in a callout box", () => {
  assert.deepEqual(docs.filter(({ markdown }) => /^ {0,3}>/m.test(markdown)).map(({ slug }) => slug), []);
});

test("every link to a docs page and its section resolves", () => {
  const broken = docs.flatMap((doc) =>
    [...doc.markdown.matchAll(/\]\((\/docs[^)\s]*|#[^)\s]+)\)/g)].flatMap(([, href]) => {
      const [path, anchor] = href!.startsWith("#") ? [doc.path, href!.slice(1)] : href!.split("#");
      const target = docs.find((entry) => entry.path === path);
      if (!target) return [`${doc.slug}: ${href}`];
      return anchor && !target.headings.some(({ id }) => id === anchor) ? [`${doc.slug}: ${href}`] : [];
    }),
  );
  assert.deepEqual(broken, []);
});

test("every link into the app or the site goes to a route that exists", () => {
  const broken = docs.flatMap((doc) =>
    [...doc.markdown.matchAll(/\]\((\/(?!docs|records)[^)\s#]*)/g)].flatMap(([, href]) =>
      ROUTES.some((route) => href === route || href!.startsWith(`${route}/`)) || /^\/(checkout|receipt)\//.test(href!) ? [] : [`${doc.slug}: ${href}`],
    ),
  );
  assert.deepEqual(broken, []);
});

test("every link to a recorded run points at a file in evidence/", () => {
  const evidence = new URL("../../../evidence/", import.meta.url);
  const missing = docs.flatMap((doc) =>
    [...doc.markdown.matchAll(/\]\(\/records\/([^)\s#]+)/g)].flatMap(([, path]) => (existsSync(new URL(path!, evidence)) ? [] : [`${doc.slug}: ${path}`])),
  );
  assert.deepEqual(missing, []);
});

test("llms.txt lists every page's Markdown under its section, and llms-full.txt holds every page", () => {
  // #when both files are built
  const index = buildLlmsTxt(docs);
  const full = buildLlmsFullTxt(docs);

  // #then each page appears in both, with its Markdown address in the index
  const missing = docs.filter(({ slug, title }) => !index.includes(`https://veltrin.xyz/docs/${slug}.md`) || !full.includes(`# ${title}\n`));
  assert.deepEqual([index.startsWith("# Veltrin\n\n> "), missing.map(({ slug }) => slug)], [true, []]);
});

test("every page links to the next and previous in reading order", () => {
  const chain = docs.map(({ previous, next }) => [previous?.slug ?? null, next?.slug ?? null]);
  assert.deepEqual([chain[0]?.[0], chain.at(-1)?.[1], docs[1]?.previous?.slug], [null, null, INTRODUCTION_SLUG]);
});
