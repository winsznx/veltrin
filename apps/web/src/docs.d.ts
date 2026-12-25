/** Modules the docs plugin builds from packages/docs. Their shapes match DocHeading and SearchableDoc there. */
declare module "virtual:docs" {
  export const HEADINGS: Readonly<Record<string, readonly { id: string; text: string; depth: number }[]>>;
  export const PAGES: Readonly<Record<string, () => Promise<{ html: string }>>>;
  export function loadSearchIndex(): Promise<typeof import("virtual:docs/search")>;
}

declare module "virtual:docs/search" {
  export const SEARCH_INDEX: readonly {
    slug: string;
    title: string;
    path: string;
    url: string;
    chunks: readonly { id: string; heading: string; text: string }[];
  }[];
}
