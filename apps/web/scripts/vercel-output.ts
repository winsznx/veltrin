import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
/** The recorded runs, served at /records/ so the docs can link each one while the repository is private. */
const evidence = fileURLToPath(new URL("../../../evidence/", import.meta.url));
const output = fileURLToPath(new URL("../../../.vercel/output/", import.meta.url));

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

const config = {
  version: 3,
  routes: [
    { src: "/(.*)", has: [{ type: "host", value: "www.veltrin.xyz" }], status: 308, headers: { Location: "https://veltrin.xyz/$1" } },
    { src: "/(.+)/", status: 308, headers: { Location: "/$1" } },
    { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    { src: "/(.*)", headers: security, continue: true },
    { src: "/(?:app|checkout|receipt|connect|records)(?:/.*)?", headers: hidden, continue: true },
    { src: "/docs/.+\\.md", headers: hidden, continue: true },
    { handle: "filesystem" },
    // A hashed file from an earlier deploy is gone. Say so, rather than cache the app's HTML under its name for a year.
    { src: "/assets/.*", status: 404, headers: { "Cache-Control": "no-store" } },
    { src: "/(.*)", dest: "/app.html", headers: hidden },
  ],
  overrides: overrides(),
};

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(dist, `${output}static`, { recursive: true });
cpSync(evidence, `${output}static/records`, { recursive: true });
writeFileSync(`${output}config.json`, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Wrote ${output} with ${Object.keys(config.overrides).length} overrides`);
