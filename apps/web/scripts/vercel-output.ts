import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
/** The recorded runs, served at /records/ so the docs can link each one while the repository is private. */
const evidence = fileURLToPath(new URL("../../../evidence/", import.meta.url));
const output = fileURLToPath(new URL("../../../.vercel/output/", import.meta.url));

const headers = {
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
};

const config = {
  version: 3,
  routes: [
    { src: "/(.*)", has: [{ type: "host", value: "www.veltrin.xyz" }], status: 308, headers: { Location: "https://veltrin.xyz/$1" } },
    { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    { src: "/(.*)", headers, continue: true },
    { handle: "filesystem" },
    { src: "/(.*)", dest: "/app.html" },
  ],
};

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(dist, `${output}static`, { recursive: true });
cpSync(evidence, `${output}static/records`, { recursive: true });
writeFileSync(`${output}config.json`, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Wrote ${output}`);
