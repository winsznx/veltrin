import { readFileSync } from "node:fs";
import { DOC_PAGES } from "./manifest.ts";
import { buildLibrary, type Doc } from "./library.ts";

const CONTENT = new URL("../content/", import.meta.url);

/** Reads and parses every page from `content/`, for the build and the API. */
export function readDocs(): Doc[] {
  return buildLibrary(Object.fromEntries(DOC_PAGES.map(({ slug }) => [slug, readFileSync(new URL(`${slug}.md`, CONTENT), "utf8")])));
}
