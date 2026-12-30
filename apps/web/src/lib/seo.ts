import { DOC_PAGES, INTRODUCTION_SLUG, SITE_URL, type DocEntry } from "../../../../packages/docs/src/manifest.ts";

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
/** What follows a page's own title, so a tab, a search result or a shared link says it's testnet. */
const SITE_NAME = `${NAME} testnet`;
const DEFAULT_IMAGE = `${SITE_URL}/og.png`;
const ORGANIZATION = { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: NAME, url: SITE_URL, logo: `${SITE_URL}/icon-512.png` };

const LANDING: PageMeta = {
  path: "/",
  title: "Veltrin: pay anyone in USDC from cash, a sale or credit on Stellar testnet",
  description: "Pay anyone in USDC on Base, Arbitrum, Ethereum or Polygon from cash, a sale, or credit against what you hold on Stellar. Your next payment in repays it by your rule. Testnet only, no real money moves.",
  image: DEFAULT_IMAGE,
  type: "website",
  indexed: true,
  jsonLd: [
    { "@context": "https://schema.org", ...ORGANIZATION },
    { "@context": "https://schema.org", "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: NAME, url: SITE_URL, publisher: { "@id": ORGANIZATION["@id"] } },
  ],
};

/** A public page outside the docs. */
interface SitePage {
  path: string;
  /** The line above the title on its share image. */
  section: string;
  title: string;
  description: string;
}

/** Pages the build writes out whole. */
const INFO_PAGES: readonly SitePage[] = [
  { path: "/security", section: "Trust", title: "Security", description: "What Veltrin can do with your testnet money and what it can't. Your vault answers to your Stellar account or your passkey, and Veltrin's scheduler key acts only under rules you add." },
  { path: "/limits", section: "Trust", title: "Limits", description: "The fixed limits of this testnet build of Veltrin, and the features held back until the core is proven." },
  { path: "/about", section: "Project", title: "About", description: "Veltrin lets you pay someone on Base with credit against the XLM you keep on Stellar, and splits what you're paid back by a rule you set. It runs on testnets." },
  { path: "/sources", section: "Trust", title: "Official sources", description: "Every testnet address Veltrin trusts and does not own, each with the official page it came from and a check that reads it." },
  { path: "/status", section: "Live", title: "Status", description: "The Veltrin API on testnet, its database, the Stellar RPC, the settlement worker, the demo payer and the account Veltrin pays network fees from, checked live." },
];

/** Pages that depend on the visitor's browser, so the build writes only their head and the app draws them. */
const BROWSER_PAGES: readonly SitePage[] = [
  { path: "/demo", section: "Live demo", title: "Demo vault", description: "Watch a funded testnet vault, read-only and with no wallet: its cash, credit and debt, its income rule, and a receipt for every payment." },
  { path: "/start", section: "Get started", title: "Start with a passkey", description: "Make a Stellar testnet account and a vault with Face ID, a fingerprint or a screen lock. No wallet and no email, and Veltrin pays the network fees." },
  { path: "/recover", section: "Get started", title: "Sign in again", description: "Sign in to your Veltrin testnet vault with your passkey, or use the recovery key you saved to add a passkey on this device." },
  { path: "/connect", section: "Get started", title: "Which wallets work", description: "The Stellar wallets that can sign for a Veltrin vault on testnet, which of them this browser has, and what Veltrin asks a wallet for." },
];

const shareImage = (slug: string): string => `${SITE_URL}/share/${slug}.png`;

function docMeta(doc: DocEntry): PageMeta {
  return {
    path: doc.path,
    title: `${doc.title} | ${NAME} Docs, testnet`,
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

/** A site page's share image name. Prefixed, since the docs have a page called security and one called limits too. */
const cardSlug = (path: string): string => `page${path.replaceAll("/", "-")}`;

function siteMeta({ path, title, description }: SitePage): PageMeta {
  return {
    path,
    title: `${title} | ${SITE_NAME}`,
    description,
    image: shareImage(cardSlug(path)),
    type: "website",
    indexed: true,
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "WebPage",
        name: title,
        description,
        url: `${SITE_URL}${path}`,
        inLanguage: "en",
        isPartOf: { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: NAME, url: SITE_URL },
        publisher: ORGANIZATION,
      },
    ],
  };
}

/** Every page the build renders to HTML, in sitemap order. */
export const RENDERED_PAGES: readonly PageMeta[] = [LANDING, ...DOC_PAGES.map(docMeta), ...INFO_PAGES.map(siteMeta)];

/** Every page that gets a head of its own over an empty shell. */
export const SHELL_PAGES: readonly PageMeta[] = BROWSER_PAGES.map(siteMeta);

/** Every page crawlers may index. sitemap.xml lists them. */
export const PUBLIC_PAGES: readonly PageMeta[] = [...RENDERED_PAGES, ...SHELL_PAGES];

/** What each site page's share image says. */
export const SITE_CARDS = [...INFO_PAGES, ...BROWSER_PAGES].map(({ path, section, title, description }) => ({ slug: cardSlug(path), section, title, description }));

/** The app, checkouts and receipts: one person's data, kept out of search. The app's shell carries this head until the page loads. */
export const PRIVATE_PAGE: PageMeta = { path: "", title: SITE_NAME, description: LANDING.description, image: DEFAULT_IMAGE, type: "website", indexed: false, jsonLd: [] };

/** The tab title of each page that isn't public, by the shape of its path. */
const PRIVATE_TITLES: readonly (readonly [RegExp, string])[] = [
  [/^\/app$/, "Home"],
  [/^\/app\/vault\/new$/, "Create your vault"],
  [/^\/app\/fund$/, "Add funds"],
  [/^\/app\/pay(?:\/new)?$/, "Pay"],
  [/^\/app\/pay\/scheduled$/, "Scheduled payments"],
  [/^\/app\/pay\/[^/]+$/, "Payment"],
  [/^\/app\/(?:receive|invoices)$/, "Get paid"],
  [/^\/app\/invoices\/new$/, "New invoice"],
  [/^\/app\/invoices\/[^/]+$/, "Invoice"],
  [/^\/app\/credit$/, "Credit"],
  [/^\/app\/rules$/, "Rules"],
  [/^\/app\/activity$/, "Activity"],
  [/^\/app\/activity\/[^/]+$/, "Receipt"],
  [/^\/app\/settings$/, "Settings"],
  [/^\/checkout\/[^/]+$/, "Pay an invoice"],
  [/^\/receipt\/[^/]+$/, "Receipt"],
];

export function metaFor(pathname: string): PageMeta {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const path = trimmed === `/docs/${INTRODUCTION_SLUG}` ? "/docs" : trimmed;
  const found = PUBLIC_PAGES.find((page) => page.path === path);
  if (found) return found;
  const title = PRIVATE_TITLES.find(([shape]) => shape.test(path))?.[1] ?? "Page not found";
  return { ...PRIVATE_PAGE, path, title: `${title} | ${SITE_NAME}` };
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
    `<meta property="og:site_name" content="${SITE_NAME}">`,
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
