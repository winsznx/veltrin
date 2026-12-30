import type { ISupportedWallet } from "@creit.tech/stellar-wallets-kit/types";
import { explain, WalletError } from "./wallet-error.ts";
import { listed } from "./wallet-list.ts";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export type Wallet = Pick<ISupportedWallet, "id" | "name" | "icon" | "url" | "isAvailable">;

type Kit = (typeof import("@creit.tech/stellar-wallets-kit/sdk"))["StellarWalletsKit"];

let loading: Promise<Kit> | null = null;

/** The kit and its wallet modules are loaded only when someone connects or signs. */
function kit(): Promise<Kit> {
  loading ??= Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("./wallet-modules.ts"),
    import("@creit.tech/stellar-wallets-kit/types"),
  ]).then(([{ StellarWalletsKit }, { walletModules }, { Networks }]) => {
    StellarWalletsKit.init({ modules: walletModules(), network: Networks.TESTNET });
    return StellarWalletsKit;
  });
  return loading;
}

export async function listWallets(): Promise<Wallet[]> {
  const wallets = await (await kit()).refreshSupportedWallets();
  return listed(wallets.map(({ id, name, icon, url, isAvailable }) => ({ id, name, icon, url, isAvailable })));
}

export async function connectWallet(id: string): Promise<string> {
  const stellar = await kit();
  try {
    stellar.setWallet(id);
    const { address } = await stellar.fetchAddress();
    return address;
  } catch (error) {
    throw explain(error);
  }
}

/**
 * Signs for testnet only. A wallet that says it's on another network is asked to switch. Albedo, Hana, OneKey,
 * Rabet and xBull never say, so for them the API's check that the signature is for testnet is what refuses it.
 */
export async function signTransaction(walletId: string, transaction: string, address: string): Promise<string> {
  const stellar = await kit();
  try {
    stellar.setWallet(walletId);
    const network = await stellar.getNetwork().catch(() => null);
    if (network && network.networkPassphrase !== TESTNET_PASSPHRASE) throw new WalletError("Your wallet is set to another network. Switch it to Testnet and sign again.");
    const { signedTxXdr } = await stellar.signTransaction(transaction, { networkPassphrase: TESTNET_PASSPHRASE, address });
    return signedTxXdr;
  } catch (error) {
    throw error instanceof WalletError ? error : explain(error);
  }
}

export async function disconnectWallet(): Promise<void> {
  if (!loading) return;
  await (await kit()).disconnect().catch((error: unknown) => console.warn("wallet disconnect", error));
}
