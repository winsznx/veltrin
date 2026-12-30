import { readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";

const EVIDENCE = fileURLToPath(new URL("../../evidence/", import.meta.url));
const PREFIX = "/records/";

/** The evidence file a /records/ path names, or null for one outside the folder. */
export function recordFile(url: string): string | null {
  const { pathname } = new URL(url, "http://localhost");
  if (!pathname.startsWith(PREFIX)) return null;
  const file = resolve(EVIDENCE, decodeURIComponent(pathname.slice(PREFIX.length)));
  return file.startsWith(EVIDENCE) ? file : null;
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

function serve(request: Connect.IncomingMessage, response: ServerResponse, next: Connect.NextFunction): void {
  const { url } = request;
  if (!url?.startsWith(PREFIX)) return next();
  const file = recordFile(url);
  if (!file || !isFile(file)) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("no such record\n");
    return;
  }
  response.writeHead(200, { "content-type": file.endsWith(".json") ? "application/json" : "text/plain; charset=utf-8" });
  response.end(readFileSync(file));
}

/** Serves evidence/ at /records/ under `vite` and `vite preview`, where the deployed site has copies of the files. */
export function recordsPlugin(): Plugin {
  return {
    name: "veltrin-records",
    configureServer: ({ middlewares }) => void middlewares.use(serve),
    configurePreviewServer: ({ middlewares }) => void middlewares.use(serve),
  };
}
