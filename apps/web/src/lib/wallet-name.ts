/** Names a wallet had before a rename, keyed by the id Stellar Wallets Kit gives it. */
const FORMER_NAMES: Record<string, string> = { varial: "Freighter" };

/** A wallet's name as a list of wallets first shows it, with its old name so someone who knows that one finds it. */
export function listedWalletName(wallet: { id: string; name: string }): string {
  const former = FORMER_NAMES[wallet.id];
  return former ? `${wallet.name} (formerly ${former})` : wallet.name;
}
