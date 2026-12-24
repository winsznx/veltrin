import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const server = fileURLToPath(new URL("../dist-ssr/", import.meta.url));
const SLOT = '<div id="root"></div>';

const shell = readFileSync(`${dist}index.html`, "utf8");
if (shell.split(SLOT).length !== 2) throw new Error(`expected one ${SLOT} in dist/index.html`);

const entry: unknown = await import(pathToFileURL(`${server}prerender.js`).href);
if (typeof entry !== "object" || entry === null || !("renderLanding" in entry) || typeof entry.renderLanding !== "function") {
  throw new Error("dist-ssr/prerender.js exports no renderLanding");
}
const landing: unknown = entry.renderLanding();
if (typeof landing !== "string") throw new Error("renderLanding returned no HTML");
if (!landing.includes('id="hero-claim"')) throw new Error("the prerendered landing has no hero headline");

const SECTIONS = ["built-on", "how", "parties", "fund", "get-paid", "repay", "schedules", "failure", "measured", "receipts", "check"];
const missing = SECTIONS.filter((id) => !landing.includes(`id="${id}"`));
if (missing.length > 0) throw new Error(`the prerendered landing is missing ${missing.join(", ")}`);
if (!landing.includes("How each payment you get splits")) throw new Error("the prerendered landing has no split card");
if (landing.includes("\u2014")) throw new Error("the prerendered landing has an em dash");

writeFileSync(`${dist}app.html`, shell);
writeFileSync(`${dist}index.html`, shell.replace(SLOT, `<div id="root">${landing}</div>`));
rmSync(server, { recursive: true, force: true });
console.log(`Prerendered / (${Math.round(landing.length / 1024)} KB of HTML); every other path gets app.html`);
