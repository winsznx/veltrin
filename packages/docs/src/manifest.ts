/** Every docs page, in reading order. The Markdown for each lives in `content/<slug>.md`. */
export const SITE_URL = "https://veltrin.xyz";
export const API_URL = "https://api.veltrin.xyz";
export const MCP_URL = `${API_URL}/mcp`;
export const INTRODUCTION_SLUG = "what-is-veltrin";

export interface DocPage {
  slug: string;
  title: string;
  description: string;
}

export interface DocGroup {
  title: string;
  pages: readonly DocPage[];
}

export const DOC_SECTIONS: readonly DocGroup[] = [
  {
    title: "Start here",
    pages: [
      {
        slug: INTRODUCTION_SLUG,
        title: "What is Veltrin",
        description: "A vault on Stellar that pays anyone in USDC on Base, Arbitrum, Ethereum or Polygon, and lets each payment you get pay back what you borrowed.",
      },
      {
        slug: "getting-started",
        title: "Getting started",
        description: "Open the demo vault with no wallet, or connect a Stellar wallet and create a vault of your own.",
      },
      {
        slug: "chains-and-testnet",
        title: "Chains and testnet",
        description: "Which chains Veltrin pays to and gets paid from, and what testnet means for the money you see.",
      },
    ],
  },
  {
    title: "Using Veltrin",
    pages: [
      { slug: "open-a-vault", title: "Open a vault", description: "Create the one vault your Stellar account owns, sign for it, and see where it lives." },
      { slug: "add-funds", title: "Add funds", description: "Deposit XLM as collateral or USDC as cash, and what each one lets you do." },
      { slug: "pay-someone", title: "Pay someone", description: "Send USDC to an address on Base, Arbitrum, Ethereum or Polygon, review the quote, sign it, and follow it to delivery." },
      { slug: "fund-a-payment", title: "Fund a payment", description: "Pay from cash, sell XLM, borrow against it, or mix them, and how Veltrin picks the plans it offers." },
      { slug: "get-paid-with-an-invoice", title: "Get paid with an invoice", description: "Make an invoice, open its address, share the checkout, and see the payment land and split." },
      { slug: "your-income-rule", title: "Your income rule", description: "Choose how each payment you get splits between repaying debt, a reserve and your own wallet." },
      { slug: "scheduled-payments", title: "Scheduled payments", description: "Set a payment that falls due on a cadence, sign each run when it opens, and cancel it when you're done." },
      { slug: "receipts-and-activity", title: "Receipts and activity", description: "Read your activity, open a receipt, and check every hash on both chains yourself." },
      { slug: "repay-and-withdraw", title: "Repay and withdraw", description: "Pay back what you borrowed, release the reserve, take cash out, and withdraw your collateral." },
    ],
  },
  {
    title: "Trust",
    pages: [
      { slug: "security", title: "Security", description: "What only your signature can do, what the API and worker can and can't do, and what Veltrin can't protect you from." },
      { slug: "limits", title: "Limits", description: "The fixed limits of this build, and the features held back until the core is proven." },
      { slug: "fees", title: "Fees", description: "Every fee a payment can carry, who takes it, and where you see it before you sign." },
      { slug: "prices-and-health", title: "Prices and health", description: "Where Veltrin's prices come from, how your borrowing health is worked out, and when credit stops." },
      { slug: "when-something-fails", title: "What happens when something fails", description: "Every way a payment can stall or be refused, what Veltrin does about it, and what you do." },
    ],
  },
  {
    title: "Build",
    pages: [
      { slug: "api", title: "API", description: "The public HTTP API: what it reads, what it builds for you to sign, and how it answers errors." },
      { slug: "contracts", title: "Contracts", description: "The vault and collection contracts, their code hashes, and the third-party contracts they call." },
      { slug: "evidence", title: "Evidence", description: "The recorded testnet runs behind every claim, and how to check each one yourself." },
      { slug: "official-sources", title: "Official sources", description: "The Stellar, Circle, Blend and Soroswap pages each address and figure was taken from." },
      { slug: "ai-assistants", title: "AI assistants and MCP", description: "Connect Claude or ChatGPT to Veltrin's MCP server to search these docs and read live vaults and receipts." },
    ],
  },
  {
    title: "Reference",
    pages: [
      { slug: "faq", title: "FAQ", description: "Short answers to the questions people ask first." },
      { slug: "glossary", title: "Glossary", description: "The words Veltrin uses, and what each one means here." },
    ],
  },
];

export interface DocEntry extends DocPage {
  section: string;
  path: string;
  url: string;
}

/** The page's path on the site. The introduction is the docs home. */
export const docPath = (slug: string): string => (slug === INTRODUCTION_SLUG ? "/docs" : `/docs/${slug}`);

export const DOC_PAGES: readonly DocEntry[] = DOC_SECTIONS.flatMap(({ title, pages }) =>
  pages.map((page) => ({ ...page, section: title, path: docPath(page.slug), url: `${SITE_URL}${docPath(page.slug)}` })),
);

export function findDocPage(slug: string): DocEntry | undefined {
  return DOC_PAGES.find((page) => page.slug === slug);
}
