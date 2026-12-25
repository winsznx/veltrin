import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

export interface ShareCard {
  slug: string;
  section: string;
  title: string;
  description: string;
}

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CACHE = new URL("../.share-cache/", import.meta.url);
const COIN = ["M16 29.5A21.5 21.5 0 0 1 59 29.5Z", "M5 34.5A21.5 21.5 0 0 0 48 34.5Z"];
const FONT = "https://api.fontshare.com/v2/css?f[]=switzer@400,500,600,700&display=swap";

const escape = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One 1200 by 630 card in the site's light theme: the mark, the section, the page title and its line. */
function card({ section, title, description }: ShareCard): string {
  const coin = COIN.map((d) => `<path d="${d}" fill="#C8125E"/>`).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${FONT}"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{width:1200px;height:630px;font-family:Switzer,system-ui,sans-serif;-webkit-font-smoothing:antialiased;color:#0D1017;background:radial-gradient(900px 600px at 20% 0%,#FFFFFF 0%,#F5F6F9 50%,#E9EBF2 100%);overflow:hidden;position:relative}
.top{position:absolute;left:88px;top:72px;display:flex;align-items:center;gap:14px;font-size:30px;font-weight:700;letter-spacing:-0.015em}
.top span{font-weight:500;color:#5F6778}
.copy{position:absolute;left:88px;right:120px;bottom:88px}
.section{font-size:24px;font-weight:600;color:#C8125E}
h1{margin-top:16px;font-size:84px;line-height:1.02;font-weight:600;letter-spacing:-0.03em;text-wrap:balance}
p{margin-top:24px;font-size:28px;line-height:1.38;color:#4A5161;max-width:960px;text-wrap:pretty}
.mark{position:absolute;right:-120px;top:-120px;opacity:.07}
</style></head><body>
<svg class="mark" width="560" height="560" viewBox="0 0 64 64">${coin}</svg>
<div class="top"><svg width="44" height="44" viewBox="0 0 64 64">${coin}</svg>Veltrin <span>Docs</span></div>
<div class="copy"><div class="section">${escape(section)}</div><h1>${escape(title)}</h1><p>${escape(description)}</p></div>
</body></html>`;
}

/** Writes `<slug>.png` for each card into `out`, rendering only the ones whose text changed since the last build. */
export async function writeShareImages(cards: readonly ShareCard[], out: string): Promise<number> {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(out, { recursive: true });
  const jobs = cards.map((entry) => {
    const html = card(entry);
    const file = new URL(`${createHash("sha256").update(html).digest("hex").slice(0, 16)}.png`, CACHE).pathname;
    return { entry, html, file };
  });
  const missing = jobs.filter(({ file }) => !existsSync(file));
  if (missing.length > 0) {
    if (!existsSync(CHROME)) throw new Error(`share images need Chrome at ${CHROME}; set CHROME_PATH`);
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const tab = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
      for (const { html, file } of missing) {
        await tab.setContent(html, { waitUntil: "networkidle" });
        const loaded = await tab.evaluate(async () => {
          await document.fonts.ready;
          return document.fonts.check('600 84px "Switzer"');
        });
        if (!loaded) throw new Error("Switzer didn't load for the share images");
        await tab.screenshot({ path: file, type: "png" });
      }
    } finally {
      await browser.close();
    }
  }
  for (const { entry, file } of jobs) copyFileSync(file, `${out}${entry.slug}.png`);
  return missing.length;
}
