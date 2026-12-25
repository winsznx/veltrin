import { DOC_PAGES, SITE_URL, type DocEntry } from "./manifest.ts";
import { parseDoc, type ParsedDoc } from "./markdown.ts";

export interface Doc extends DocEntry, ParsedDoc {
  markdown: string;
  previous: DocEntry | null;
  next: DocEntry | null;
}

/** Parses every manifest page from its Markdown, keyed by slug. A page without Markdown throws, so a broken link can't ship. */
export function buildLibrary(sources: Readonly<Record<string, string>>): Doc[] {
  return DOC_PAGES.map((page, index) => {
    const markdown = sources[page.slug];
    if (markdown === undefined) throw new Error(`content/${page.slug}.md is missing`);
    return {
      ...page,
      ...parseDoc(markdown, page.title),
      markdown,
      previous: DOC_PAGES[index - 1] ?? null,
      next: DOC_PAGES[index + 1] ?? null,
    };
  });
}

/** One page as served to language models: title, summary and canonical URL first, with links that work off the site. */
export function docAsMarkdown(doc: Pick<Doc, "title" | "description" | "url" | "markdown">): string {
  return `# ${doc.title}\n\n> ${doc.description}\n\nSource: ${doc.url}\n\n${absoluteLinks(doc.markdown.trim())}\n`;
}

/** Makes the site's own links absolute, so a page read outside the site still links back to it. */
export function absoluteLinks(markdown: string): string {
  return markdown.replace(/\]\((\/(?:docs|records|app|demo|start|status|limits|security|sources|about)\b)/g, `](${SITE_URL}$1`);
}
