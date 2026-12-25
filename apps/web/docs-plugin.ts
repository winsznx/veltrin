import type { Plugin } from "vite";
import { readDocs } from "../../packages/docs/src/files.ts";
import type { Doc } from "../../packages/docs/src/library.ts";

const INDEX = "virtual:docs";
const SEARCH = "virtual:docs/search";
const PAGE = "virtual:docs/page/";
const CONTENT = new URL("../../packages/docs/content/", import.meta.url);

/**
 * Parses the docs' Markdown at build time, so marked never ships to the browser.
 * `virtual:docs` holds every page's headings and a loader per page; each page's HTML and the search index are their own chunks.
 */
export function docsPlugin(): Plugin {
  let docs: Doc[] | null = null;
  const load = (): Doc[] => (docs ??= readDocs());
  return {
    name: "veltrin-docs",
    resolveId: (id) => (id === INDEX || id === SEARCH || id.startsWith(PAGE) ? `\0${id}` : null),
    load(id) {
      if (!id.startsWith("\0virtual:docs")) return null;
      for (const { slug } of load()) this.addWatchFile(new URL(`${slug}.md`, CONTENT).pathname);
      const key = id.slice(1);
      if (key === INDEX) {
        const headings = Object.fromEntries(load().map(({ slug, headings: list }) => [slug, list]));
        const pages = load()
          .map(({ slug }) => `${JSON.stringify(slug)}: () => import(${JSON.stringify(`${PAGE}${slug}`)})`)
          .join(",\n");
        return `export const HEADINGS = ${JSON.stringify(headings)};\nexport const PAGES = {\n${pages}\n};\nexport const loadSearchIndex = () => import(${JSON.stringify(SEARCH)});\n`;
      }
      if (key === SEARCH) {
        const index = load().map(({ slug, title, path, url, chunks }) => ({ slug, title, path, url, chunks: chunks.map(({ id: chunkId, heading, text }) => ({ id: chunkId, heading, text })) }));
        return `export const SEARCH_INDEX = ${JSON.stringify(index)};\n`;
      }
      const doc = load().find(({ slug }) => `${PAGE}${slug}` === key);
      if (!doc) throw new Error(`no docs page for ${key}`);
      return `export const html = ${JSON.stringify(doc.html)};\n`;
    },
    handleHotUpdate({ file, server }) {
      if (!file.startsWith(CONTENT.pathname)) return;
      docs = null;
      for (const id of [INDEX, SEARCH, ...readDocs().map(({ slug }) => `${PAGE}${slug}`)]) {
        const module = server.moduleGraph.getModuleById(`\0${id}`);
        if (module) server.moduleGraph.invalidateModule(module);
      }
      server.ws.send({ type: "full-reload" });
    },
  };
}
