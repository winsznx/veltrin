/**
 * Serves the built web app the way Vercel does: a file when one exists, a prerendered page from
 * `path.html`, and the app shell for every other path.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

export const DIST = fileURLToPath(new URL("../../apps/web/dist/", import.meta.url));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml",
};

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

/** The file the host answers a path with. */
export function fileFor(dist: string, pathname: string): string {
  const relative = normalize(decodeURIComponent(pathname)).replace(/^\/+/, "");
  if (relative.startsWith("..")) return `${dist}app.html`;
  if (relative === "") return `${dist}index.html`;
  if (isFile(`${dist}${relative}`)) return `${dist}${relative}`;
  if (isFile(`${dist}${relative}.html`)) return `${dist}${relative}.html`;
  return `${dist}app.html`;
}

/** Starts the server on a free port on 127.0.0.1 and gives its origin. */
export async function serveDist(dist = DIST): Promise<{ origin: string; server: Server }> {
  if (!isFile(`${dist}index.html`) || !isFile(`${dist}app.html`)) throw new Error(`no build in ${dist}: run pnpm --filter @veltrin/web build first`);
  const server = createServer((request, response) => {
    const file = fileFor(dist, new URL(request.url ?? "/", "http://localhost").pathname);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the server has no port");
  return { origin: `http://127.0.0.1:${address.port}`, server };
}
