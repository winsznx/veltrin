import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readDocs } from "../../../packages/docs/src/files.ts";
import { docAsMarkdown } from "../../../packages/docs/src/library.ts";
import { buildLlmsFullTxt, buildLlmsTxt } from "../../../packages/docs/src/llms.ts";
import { SITE_URL } from "../../../packages/docs/src/manifest.ts";
import type { PageMeta } from "../src/lib/seo.ts";
import { writeShareImages, type ShareCard } from "./share-images.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const server = fileURLToPath(new URL("../dist-ssr/", import.meta.url));
const SLOT = '<div id="root"></div>';
const HEAD = "<!--head-->";
/** The router's page paths, for scripts/vercel-output.ts. It isn't served. */
const CLIENT_PATHS_FILE = "client-paths.json";

interface Entry {
  renderPage: (path: string) => Promise<string>;
  headTags: (meta: PageMeta) => string;
  RENDERED_PAGES: readonly PageMeta[];
  SHELL_PAGES: readonly PageMeta[];
  PRIVATE_PAGE: PageMeta;
  SITE_CARDS: readonly Omit<ShareCard, "label">[];
  CLIENT_PATHS: readonly string[];
}

const isEntry = (value: unknown): value is Entry =>
  typeof value === "object" && value !== null && "renderPage" in value && typeof value.renderPage === "function" && "headTags" in value && "RENDERED_PAGES" in value && Array.isArray(value.RENDERED_PAGES) && "SHELL_PAGES" in value && Array.isArray(value.SHELL_PAGES) && "PRIVATE_PAGE" in value && "SITE_CARDS" in value && Array.isArray(value.SITE_CARDS) && "CLIENT_PATHS" in value && Array.isArray(value.CLIENT_PATHS);

const shell = readFileSync(`${dist}index.html`, "utf8");
for (const marker of [SLOT, HEAD]) if (shell.split(marker).length !== 2) throw new Error(`expected one ${marker} in dist/index.html`);

const entry: unknown = await import(pathToFileURL(`${server}prerender.js`).href);
if (!isEntry(entry)) throw new Error("dist-ssr/prerender.js doesn't export renderPage, headTags, RENDERED_PAGES, SHELL_PAGES, PRIVATE_PAGE, SITE_CARDS and CLIENT_PATHS");

/** Where a page's HTML goes, so the host serves `/docs/fees` from `docs/fees.html`. */
const fileFor = (path: string): string => (path === "/" ? "index.html" : `${path.slice(1)}.html`);

const write = (file: string, body: string): void => {
  mkdirSync(dirname(`${dist}${file}`), { recursive: true });
  writeFileSync(`${dist}${file}`, body);
};

function checkLanding(html: string): void {
  if (!html.includes('id="hero-claim"')) throw new Error("the prerendered landing has no hero headline");
  const sections = ["built-on", "how", "parties", "fund", "get-paid", "repay", "schedules", "failure", "measured", "receipts", "check"];
  const missing = sections.filter((id) => !html.includes(`id="${id}"`));
  if (missing.length > 0) throw new Error(`the prerendered landing is missing ${missing.join(", ")}`);
  if (!html.includes("How each payment you get splits")) throw new Error("the prerendered landing has no split card");
}

const pages: { path: string; file: string; kb: number }[] = [];
for (const meta of entry.RENDERED_PAGES) {
  const html = await entry.renderPage(meta.path);
  if (meta.path === "/") checkLanding(html);
  if (meta.path.startsWith("/docs") && !html.includes('id="doc-title"')) throw new Error(`${meta.path} rendered without its article`);
  if (html.includes("\u2014")) throw new Error(`${meta.path} has an em dash`);
  const file = fileFor(meta.path);
  write(file, shell.replace(HEAD, entry.headTags(meta)).replace(SLOT, `<div id="root" data-path="${meta.path}">${html}</div>`));
  pages.push({ path: meta.path, file, kb: Math.round(html.length / 1024) });
}
for (const meta of entry.SHELL_PAGES) write(fileFor(meta.path), shell.replace(HEAD, entry.headTags(meta)));
write("app.html", shell.replace(HEAD, entry.headTags(entry.PRIVATE_PAGE)));
write(CLIENT_PATHS_FILE, `${JSON.stringify(entry.CLIENT_PATHS, null, 2)}\n`);

const docs = readDocs();
for (const doc of docs) write(`docs/${doc.slug}.md`, docAsMarkdown(doc));
write("llms.txt", buildLlmsTxt(docs));
write("llms-full.txt", buildLlmsFullTxt(docs));

const urls = [...entry.RENDERED_PAGES, ...entry.SHELL_PAGES].map(({ path }) => `  <url><loc>${SITE_URL}${path}</loc></url>`).join("\n");
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
write(
  "robots.txt",
  ["User-agent: *", "Allow: /", "Disallow: /app", "Disallow: /checkout/", "Disallow: /receipt/", "", `Sitemap: ${SITE_URL}/sitemap.xml`, ""].join("\n"),
);

const { rendered, plain } = await writeShareImages(
  [
    ...docs.map(({ slug, section, title, description }) => ({ slug, section, title, description, label: "Docs, Stellar testnet" })),
    ...entry.SITE_CARDS.map((entryCard) => ({ ...entryCard, label: "Stellar testnet" })),
  ],
  `${dist}share/`,
);

rmSync(server, { recursive: true, force: true });
console.log(`Prerendered ${pages.length} pages, and wrote a head for ${entry.SHELL_PAGES.length} the browser draws: ${pages.map(({ path, kb }) => `${path} (${kb} KB)`).join(", ")}`);
console.log(`Wrote ${docs.length} Markdown pages, llms.txt, llms-full.txt, sitemap.xml, robots.txt and ${docs.length + entry.SITE_CARDS.length} share images (${rendered} rendered fresh, ${plain} the site's own)`);
