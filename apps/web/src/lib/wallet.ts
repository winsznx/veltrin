import type { ISupportedWallet } from "@creit.tech/stellar-wallets-kit/types";
import { listed } from "./wallet-list.ts";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export type Wallet = Pick<ISupportedWallet, "id" | "name" | "icon" | "url" | "isAvailable">;

type Kit = (typeof import("@creit.tech/stellar-wallets-kit/sdk"))["StellarWalletsKit"];

let loading: Promise<Kit> | null = null;

/** The kit and its wallet modules are loaded only when someone connects or signs. */
function kit(): Promise<Kit> {
  loading ??= Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/modules/utils"),
    import("@creit.tech/stellar-wallets-kit/types"),
  ]).then(([{ StellarWalletsKit }, { defaultModules }, { Networks }]) => {
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    return StellarWalletsKit;
  });
  return loading;
}

/** A wallet's refusal, worded for the person who just closed it. */
export class WalletError extends Error {}

function explain(error: unknown): WalletError {
  const message = typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error);
  if (/reject|declin|denied|cancel|closed|user/i.test(message)) return new WalletError("You closed the wallet without signing. Nothing was sent.");
  if (/not.*(installed|available)|no wallet/i.test(message)) return new WalletError("That wallet isn't available in this browser. Install it or pick another.");
  return new WalletError(`The wallet said: ${message}`);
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
 * Signs for testnet only. A wallet that says it's on another network is asked to switch. Albedo, Hana, LOBSTR,
 * OneKey, Rabet and xBull never say, so for them the API's check that the signature is for testnet is what refuses it.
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
