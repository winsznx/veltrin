/** The places the app's navigation lists, primary first, and which place each route belongs to. */

export type PlaceKey = "home" | "pay" | "get-paid" | "credit" | "activity" | "rules" | "settings" | "help";

export interface Place {
  key: PlaceKey;
  label: string;
  to: string;
  /** Primary places lead the rail and fill the phone's bottom bar. */
  primary: boolean;
  /** Opens outside the app's own frame. */
  outside?: boolean;
}

export const PLACES: readonly Place[] = [
  { key: "home", label: "Home", to: "/app", primary: true },
  { key: "pay", label: "Pay", to: "/app/pay/new", primary: true },
  { key: "get-paid", label: "Get paid", to: "/app/receive", primary: true },
  { key: "credit", label: "Credit", to: "/app/credit", primary: true },
  { key: "activity", label: "Activity", to: "/app/activity", primary: false },
  { key: "rules", label: "Rules", to: "/app/rules", primary: false },
  { key: "settings", label: "Settings", to: "/app/settings", primary: false },
  { key: "help", label: "Help", to: "/docs", primary: false, outside: true },
];

export const PRIMARY_PLACES: readonly Place[] = PLACES.filter(({ primary }) => primary);
export const SECONDARY_PLACES: readonly Place[] = PLACES.filter(({ primary }) => !primary);

/** A route that isn't a place's own address but belongs to it, with what the breadcrumb adds after the place. */
export interface Alias {
  /** The route's path, where a `:name` segment matches any one segment. */
  path: string;
  place: PlaceKey;
  label?: string;
}

export const ALIASES: readonly Alias[] = [
  { path: "/app/pay", place: "pay" },
  { path: "/app/pay/scheduled", place: "pay", label: "Scheduled payments" },
  { path: "/app/pay/:id", place: "pay", label: "Payment" },
  { path: "/app/invoices", place: "get-paid" },
  { path: "/app/invoices/new", place: "get-paid", label: "New invoice" },
  { path: "/app/invoices/:id", place: "get-paid", label: "Invoice" },
  { path: "/app/fund", place: "credit", label: "Add funds" },
  { path: "/app/activity/:id", place: "activity", label: "Payment" },
  { path: "/app/vault/new", place: "home", label: "Create your vault" },
];

export interface Where {
  place: Place | null;
  /** The place's label, then the page's own when it isn't the place's address. */
  trail: string[];
}

/** How many literal segments `pattern` matched in `segments`, or null when it doesn't match. */
function literalMatch(pattern: string, segments: string[]): number | null {
  const wanted = pattern.split("/");
  if (wanted.length !== segments.length) return null;
  let literal = 0;
  for (const [index, part] of wanted.entries()) {
    const got = segments[index]!;
    if (part.startsWith(":")) {
      if (got === "") return null;
      continue;
    }
    if (part !== got) return null;
    literal += 1;
  }
  return literal;
}

/** The place a path belongs to, preferring the candidate with the most literal segments. */
export function currentPlace(pathname: string): Where {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const segments = path.split("/");
  const candidates = [
    ...PLACES.map((place) => ({ path: place.to, place: place.key, label: undefined })),
    ...ALIASES,
  ];
  let best: { alias: Alias; literal: number } | null = null;
  for (const alias of candidates) {
    const literal = literalMatch(alias.path, segments);
    if (literal !== null && (best === null || literal > best.literal)) best = { alias, literal };
  }
  if (!best) return { place: null, trail: [] };
  const place = PLACES.find(({ key }) => key === best.alias.place)!;
  return { place, trail: best.alias.label ? [place.label, best.alias.label] : [place.label] };
}
