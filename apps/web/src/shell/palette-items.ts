/** What the command palette can open or do, and how a query picks from it. */

export type PaletteAction = "receive" | "copy-vault" | "theme" | "connect" | "watch-demo" | "disconnect";

interface Common {
  key: string;
  label: string;
  description: string;
  /** More words a query can match, beyond the label and description. */
  search: string;
}

export type PaletteItem = (Common & { kind: "page"; to: string }) | (Common & { kind: "action"; action: PaletteAction });

export interface PaletteContext {
  theme: "light" | "dark";
  /** The vault being shown, owned or watched. */
  vault: string | null;
  viewer: "none" | "demo" | "owner";
}

const PAGES: (Common & { to: string })[] = [
  { key: "home", label: "Home", to: "/app", description: "Cash, credit, debt and what's moving", search: "overview dashboard balance" },
  { key: "pay", label: "Pay someone", to: "/app/pay/new", description: "Send USDC to Base, Arbitrum, Ethereum or Polygon", search: "send payout transfer quote" },
  { key: "scheduled", label: "Scheduled payments", to: "/app/pay/scheduled", description: "Payments that fall due on a cadence", search: "recurring schedule weekly monthly" },
  { key: "get-paid", label: "Get paid", to: "/app/receive", description: "Your invoices and the vault's address", search: "receive income invoices" },
  { key: "invoice", label: "New invoice", to: "/app/invoices/new", description: "Ask a client for USDC from any of the four chains", search: "bill request checkout" },
  { key: "credit", label: "Credit", to: "/app/credit", description: "Borrowed, limit, health, repay and withdraw", search: "borrow debt loan health repay withdraw collateral" },
  { key: "fund", label: "Add funds", to: "/app/fund", description: "Pledge XLM or add USDC cash", search: "deposit collateral top up" },
  { key: "activity", label: "Activity", to: "/app/activity", description: "Every payment out and in, with both chains' hashes", search: "history receipts transactions" },
  { key: "rules", label: "Rules", to: "/app/rules", description: "How income splits between debt, reserve and you", search: "rule split repay reserve automatic repayment cap" },
  { key: "settings", label: "Settings", to: "/app/settings", description: "Wallet or account, vault and display", search: "preferences time zone account recovery key passkeys" },
  { key: "recover", label: "Sign in with a passkey", to: "/recover", description: "Get back into a passkey account, or add this device with your recovery key", search: "login recovery key new device" },
  { key: "help", label: "Help", to: "/docs", description: "How Veltrin works, step by step", search: "docs documentation guide faq" },
  { key: "status", label: "Status", to: "/status", description: "Whether the API, worker and chains are up", search: "health uptime" },
  { key: "security", label: "Security", to: "/security", description: "What protects the vault, and what can't", search: "safety threat audit" },
  { key: "limits", label: "Limits", to: "/limits", description: "The fixed limits of this build", search: "testnet caps" },
];

/** Every page, then the actions that fit who's looking and what's shown. */
export function paletteItems({ theme, vault, viewer }: PaletteContext): PaletteItem[] {
  const next = theme === "dark" ? "light" : "dark";
  const actions: (Common & { action: PaletteAction; when: boolean })[] = [
    { key: "receive", action: "receive", label: "Receive USDC", description: "Show the vault's address on Stellar", search: "deposit address qr", when: vault !== null },
    { key: "copy-vault", action: "copy-vault", label: "Copy vault address", description: "Put the vault's Stellar address on the clipboard", search: "clipboard contract", when: vault !== null },
    { key: "theme", action: "theme", label: `Switch to ${next} theme`, description: "Change how the app looks on this device", search: "dark light mode appearance", when: true },
    { key: "connect", action: "connect", label: "Connect wallet", description: "Sign in with a Stellar wallet", search: "sign in login freighter", when: viewer !== "owner" },
    { key: "watch-demo", action: "watch-demo", label: "Watch the demo vault", description: "A funded testnet vault, watch-only", search: "example try", when: viewer === "none" },
    { key: "disconnect", action: "disconnect", label: "Disconnect wallet", description: "Forget the wallet on this device", search: "sign out logout", when: viewer === "owner" },
  ];
  return [
    ...PAGES.map((page): PaletteItem => ({ kind: "page", ...page })),
    ...actions.filter(({ when }) => when).map(({ when: _when, ...action }): PaletteItem => ({ kind: "action", ...action })),
  ];
}

function rank(item: PaletteItem, query: string): number {
  const label = item.label.toLowerCase();
  if (label.startsWith(query)) return 0;
  if (label.split(/\s+/).some((word) => word.startsWith(query))) return 1;
  return 2;
}

/** The items every word of the query appears in, label matches first, otherwise in list order. */
export function searchPalette(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return [...items];
  const words = wanted.split(/\s+/);
  return items
    .map((item, index) => ({ item, index, text: `${item.label} ${item.description} ${item.search}`.toLowerCase() }))
    .filter(({ text }) => words.every((word) => text.includes(word)))
    .sort((a, b) => rank(a.item, wanted) - rank(b.item, wanted) || a.index - b.index)
    .map(({ item }) => item);
}
