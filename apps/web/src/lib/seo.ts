import { DOC_PAGES, SITE_URL, type DocEntry } from "../../../../packages/docs/src/manifest.ts";

/** What one page puts in its head, for crawlers and link previews. The build writes it into each page's HTML, and the browser keeps it current. */
export interface PageMeta {
  path: string;
  title: string;
  description: string;
  image: string;
  type: "website" | "article";
  indexed: boolean;
  markdown?: string;
  jsonLd: readonly object[];
}

const NAME = "Veltrin";
const DEFAULT_IMAGE = `${SITE_URL}/og.png`;
const ORGANIZATION = { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: NAME, url: SITE_URL, logo: `${SITE_URL}/icon-512.png` };

const LANDING: PageMeta = {
  path: "/",
  title: "Veltrin: pay anyone in USDC from cash, a sale or credit on Stellar",
  description: "Pay anyone in USDC on Base, Arbitrum, Ethereum or Polygon from cash, a sale, or credit against what you hold on Stellar. Your next payment in repays it by your rule.",
  image: DEFAULT_IMAGE,
  type: "website",
  indexed: true,
  jsonLd: [
    { "@context": "https://schema.org", ...ORGANIZATION },
    { "@context": "https://schema.org", "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: NAME, url: SITE_URL, publisher: { "@id": ORGANIZATION["@id"] } },
  ],
};

const PAGES: readonly Omit<PageMeta, "image" | "type" | "indexed" | "jsonLd">[] = [
  { path: "/security", title: "Security", description: "What Veltrin can do with your money and what it can't. Your vault answers to your Stellar account or your passkey, and Veltrin's scheduler key acts only under rules you add." },
  { path: "/limits", title: "Limits", description: "The fixed limits of this build of Veltrin, and the features held back until the core is proven." },
  { path: "/about", title: "About", description: "Veltrin lets you pay someone on Base with credit against the XLM you keep on Stellar, and splits what you're paid back by a rule you set." },
  { path: "/sources", title: "Official sources", description: "Every address Veltrin trusts and does not own, each with the official page it came from and a check that reads it on chain." },
  { path: "/status", title: "Status", description: "The Veltrin API, its database, the Stellar RPC, the settlement worker, the demo payer and the account Veltrin pays network fees from, checked live." },
];

const shareImage = (slug: string): string => `${SITE_URL}/share/${slug}.png`;

function docMeta(doc: DocEntry): PageMeta {
  return {
    path: doc.path,
    title: `${doc.title} | ${NAME} Docs`,
    description: doc.description,
    image: shareImage(doc.slug),
    type: "article",
    indexed: true,
    markdown: `/docs/${doc.slug}.md`,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "TechArticle",
        headline: doc.title,
        description: doc.description,
        url: doc.url,
        image: shareImage(doc.slug),
        articleSection: doc.section,
        inLanguage: "en",
        isPartOf: { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: NAME, url: SITE_URL },
        publisher: ORGANIZATION,
      },
    ],
  };
}

/** Every page crawlers may index, in sitemap order. The build prerenders each one and lists it in sitemap.xml. */
export const PUBLIC_PAGES: readonly PageMeta[] = [
  LANDING,
  ...DOC_PAGES.map(docMeta),
  ...PAGES.map((page) => ({ ...page, title: `${page.title} | ${NAME}`, image: DEFAULT_IMAGE, type: "website" as const, indexed: true, jsonLd: [] })),
];

/** The app, checkouts and receipts: one person's data, kept out of search. */
const PRIVATE: PageMeta = { path: "", title: NAME, description: LANDING.description, image: DEFAULT_IMAGE, type: "website", indexed: false, jsonLd: [] };

export function metaFor(pathname: string): PageMeta {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PUBLIC_PAGES.find((page) => page.path === path) ?? { ...PRIVATE, path };
}

const escape = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The page's head tags as HTML, for the build to write into the prerendered page. */
export function headTags(meta: PageMeta): string {
  const url = `${SITE_URL}${meta.path === "/" ? "/" : meta.path}`;
  const tags = [
    `<title>${escape(meta.title)}</title>`,
    `<meta name="description" content="${escape(meta.description)}">`,
    meta.indexed ? `<link rel="canonical" href="${url}">` : `<meta name="robots" content="noindex, nofollow">`,
    meta.markdown ? `<link rel="alternate" type="text/markdown" href="${meta.markdown}" title="This page as Markdown">` : "",
    `<meta property="og:type" content="${meta.type}">`,
    `<meta property="og:site_name" content="${NAME}">`,
    `<meta property="og:title" content="${escape(meta.title)}">`,
    `<meta property="og:description" content="${escape(meta.description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${meta.image}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escape(meta.title)}">`,
    `<meta name="twitter:description" content="${escape(meta.description)}">`,
    `<meta name="twitter:image" content="${meta.image}">`,
    ...meta.jsonLd.map((data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`),
  ];
  return tags.filter(Boolean).join("\n");
}
