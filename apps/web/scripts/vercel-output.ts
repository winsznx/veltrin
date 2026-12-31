import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { INTRODUCTION_SLUG } from "../../../packages/docs/src/manifest.ts";

const pinned = readFileSync(new URL("../../../.nvmrc", import.meta.url), "utf8").trim();
const running = process.versions.node.split(".")[0];
if (running !== pinned) console.warn(`This is Node ${process.versions.node}. The site is built with Node ${pinned}, which .nvmrc pins and CI runs.`);

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
/** The recorded runs, served at /records/ so the docs can link each one while the repository is private. */
const evidence = fileURLToPath(new URL("../../../evidence/", import.meta.url));
const output = fileURLToPath(new URL("../../../.vercel/output/", import.meta.url));
/** Written by scripts/prerender.ts from the router: every path the app answers with a page. */
const clientPaths = `${dist}client-paths.json`;

const security = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
};
const hidden = { "X-Robots-Tag": "noindex, nofollow" };

/** Every prerendered page, served without its .html: `docs/fees.html` answers at /docs/fees. */
function overrides(): Record<string, { path?: string; contentType: string }> {
  const files = readdirSync(dist, { recursive: true, encoding: "utf8" });
  return Object.fromEntries(
    files.flatMap((file) => {
      if (file.endsWith(".md")) return [[file, { contentType: "text/markdown; charset=utf-8" }]];
      if (file.endsWith(".txt")) return [[file, { contentType: "text/plain; charset=utf-8" }]];
      if (!file.endsWith(".html") || file === "index.html" || file === "app.html") return [];
      return [[file, { path: file.slice(0, -".html".length), contentType: "text/html; charset=utf-8" }]];
    }),
  );
}

const isPatterns = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string");
const patterns: unknown = JSON.parse(readFileSync(clientPaths, "utf8"));
if (!isPatterns(patterns)) throw new Error(`${clientPaths} holds no page paths. Run the web build first`);
/** Every docs page is prerendered, so a /docs path the files don't hold has no page. */
const appPaths = patterns.filter((source) => !source.startsWith("^/docs/"));

const config = {
  version: 3,
  routes: [
    { src: "/(.*)", has: [{ type: "host", value: "www.veltrin.xyz" }], status: 308, headers: { Location: "https://veltrin.xyz/$1" } },
    { src: "/(.+)/", status: 308, headers: { Location: "/$1" } },
    // The introduction is the docs home, though its Markdown and its search entry carry its own name.
    { src: `/docs/${INTRODUCTION_SLUG}`, status: 308, headers: { Location: "/docs" } },
    { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    // The marks aren't hashed, so a day keeps them from being asked for again on every screen and still lets one change.
    { src: "/logos/(.*)", headers: { "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800" }, continue: true },
    { src: "/(.*)", headers: security, continue: true },
    { src: "/(?:app|checkout|receipt|records)(?:/.*)?", headers: hidden, continue: true },
    { src: "/docs/.+\\.md", headers: hidden, continue: true },
    { handle: "filesystem" },
    // A hashed file from an earlier deploy is gone. Say so, rather than cache the app's HTML under its name for a year.
    { src: "/assets/.*", status: 404, headers: { "Cache-Control": "no-store" } },
    ...appPaths.map((src) => ({ src, dest: "/app.html", headers: hidden })),
    // Anything else gets the same screen, "There's no page here", with the status that says so.
    { src: "/(.*)", dest: "/app.html", status: 404, headers: hidden },
  ],
  overrides: overrides(),
};

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(dist, `${output}static`, { recursive: true, filter: (source) => source !== clientPaths });
cpSync(evidence, `${output}static/records`, { recursive: true });
writeFileSync(`${output}config.json`, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Wrote ${output} with ${Object.keys(config.overrides).length} overrides`);
