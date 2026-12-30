/** MetaMask's Stellar adapter, which connects on mainnet only, so it can never sign for testnet. */
const MAINNET_ONLY = new Set(["metamask"]);
/** Wallets that run on their own site as well, which the kit always calls available, installed or not. */
const ON_THE_WEB = new Set(["albedo", "ghostsig", "xbull"]);

/** Wallets Veltrin has signed with on the deployed app, keyed by the kit's id, with the record of each run. */
export const TESTED_WALLETS: Partial<Record<string, string>> = { varial: "payments/schedule-wallet-consent-c8738cdd856c.json" };

/** Whether this browser has the wallet, the wallet works from its own site, or it has to be installed. */
export type Reach = "detected" | "web" | "missing";

interface Listed {
  id: string;
  name: string;
  isAvailable: boolean;
}

export const reachOf = ({ id, isAvailable }: Pick<Listed, "id" | "isAvailable">): Reach => (!isAvailable ? "missing" : ON_THE_WEB.has(id) ? "web" : "detected");

/** This browser's own wallets come first, then a tested one it doesn't have, then those on the web, then the rest to install. */
function rank(wallet: Listed): number {
  const reach = reachOf(wallet);
  if (reach === "detected") return 0;
  if (TESTED_WALLETS[wallet.id]) return 1;
  return reach === "web" ? 2 : 3;
}

/** The wallets that can sign on testnet, in the order a list shows them. */
export function listed<T extends Listed>(wallets: readonly T[]): T[] {
  const untested = ({ id }: Listed): number => (TESTED_WALLETS[id] ? 0 : 1);
  return wallets
    .filter(({ id }) => !MAINNET_ONLY.has(id))
    .sort((left, right) => rank(left) - rank(right) || untested(left) - untested(right) || left.name.localeCompare(right.name));
}
