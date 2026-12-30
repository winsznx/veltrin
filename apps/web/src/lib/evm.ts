/** EIP-1193, the one interface every EVM browser wallet speaks. */
export interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export interface EvmWallet {
  id: string;
  name: string;
  icon: string | null;
  provider: Eip1193;
}

interface AnnounceDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: Eip1193;
}

declare global {
  interface Window {
    ethereum?: Eip1193;
  }
}

/** The EVM chain a wallet must be on, as `GET /chains` describes it. */
export interface EvmNetwork {
  name: string;
  chainId: number;
  rpcUrl: string;
  explorer: string;
  gas: { name: string; symbol: string; decimals: number };
}

const RECEIPT_POLL_MS = 2_000;
const RECEIPT_WAIT_MS = 5 * 60_000;

/** A page that helps the payer fix what went wrong. */
export interface HelpLink {
  label: string;
  href: string;
}

/** A wallet's refusal or a chain failure, worded for the payer, with where to go when a page can fix it. */
export class EvmError extends Error {
  readonly help: HelpLink | null;
  constructor(message: string, help: HelpLink | null = null) {
    super(message);
    this.help = help;
  }
}

function codeOf(error: unknown): number | null {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "number" ? error.code : null;
}

function explain(error: unknown): EvmError {
  if (error instanceof EvmError) return error;
  const code = codeOf(error);
  if (code === 4001) return new EvmError("You closed the wallet without sending. Nothing was sent.");
  if (code === 4100) return new EvmError("The wallet hasn't allowed this site yet. Connect it and try again.");
  if (code === -32002) return new EvmError("The wallet already has a request open. Finish or close it there first.");
  const message = typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error);
  return new EvmError(`The wallet said: ${message}`);
}

/** Every wallet that announces itself under EIP-6963, or the injected one if none does. */
export function discoverWallets(waitMs = 400): Promise<EvmWallet[]> {
  return new Promise((resolve) => {
    const found = new Map<string, EvmWallet>();
    const onAnnounce = (event: Event) => {
      const { info, provider } = (event as CustomEvent<AnnounceDetail>).detail;
      found.set(info.uuid, { id: info.uuid, name: info.name, icon: info.icon, provider });
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      const wallets = [...found.values()];
      if (wallets.length === 0 && window.ethereum) wallets.push({ id: "injected", name: "Browser wallet", icon: null, provider: window.ethereum });
      resolve(wallets);
    }, waitMs);
  });
}

export async function connectEvm(provider: Eip1193): Promise<`0x${string}`> {
  try {
    const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
    const account = accounts[0];
    if (!account) throw new EvmError("The wallet shared no account.");
    return account as `0x${string}`;
  } catch (error) {
    throw explain(error);
  }
}

/** Moves the wallet to `network`, adding the network first if the wallet doesn't know it. */
export async function switchTo(provider: Eip1193, network: EvmNetwork): Promise<void> {
  const chainId = `0x${network.chainId.toString(16)}`;
  const onIt = async () => String(await provider.request({ method: "eth_chainId" })).toLowerCase() === chainId;
  try {
    if (await onIt()) return;
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
    } catch (error) {
      if (codeOf(error) !== 4902) throw error;
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId, chainName: network.name, nativeCurrency: network.gas, rpcUrls: [network.rpcUrl], blockExplorerUrls: [network.explorer] }],
      });
    }
    if (!(await onIt())) throw new EvmError(`The wallet is still on another network. Switch it to ${network.name} and try again.`);
  } catch (error) {
    throw explain(error);
  }
}

const pad = (address: string) => address.toLowerCase().replace(/^0x/, "").padStart(64, "0");

export async function balances(provider: Eip1193, usdc: string, owner: string): Promise<{ usdc: bigint; gas: bigint }> {
  const [token, gas] = await Promise.all([
    provider.request({ method: "eth_call", params: [{ to: usdc, data: `0x70a08231${pad(owner)}` }, "latest"] }),
    provider.request({ method: "eth_getBalance", params: [owner, "latest"] }),
  ]);
  return { usdc: BigInt(String(token) === "0x" ? 0 : String(token)), gas: BigInt(String(gas)) };
}

/** Sends one call and waits until the chain includes it. A reverted call is an error, never a success. */
export async function sendAndWait(provider: Eip1193, network: EvmNetwork, from: string, call: { to: string; data: string }): Promise<`0x${string}`> {
  let hash: `0x${string}`;
  try {
    hash = (await provider.request({ method: "eth_sendTransaction", params: [{ from, to: call.to, data: call.data }] })) as `0x${string}`;
  } catch (error) {
    throw explain(error);
  }
  const deadline = Date.now() + RECEIPT_WAIT_MS;
  while (Date.now() < deadline) {
    const receipt = (await provider.request({ method: "eth_getTransactionReceipt", params: [hash] }).catch((error: unknown) => {
      console.warn("receipt not read yet", error);
      return null;
    })) as { status?: string } | null;
    if (receipt?.status === "0x1") return hash;
    if (receipt?.status === "0x0") throw new EvmError(`${network.name} ran the transaction and it failed, so nothing was paid. Transaction ${hash}`);
    await new Promise((resolve) => setTimeout(resolve, RECEIPT_POLL_MS));
  }
  throw new EvmError(`${network.name} hasn't included transaction ${hash} after five minutes. Check it in your wallet before paying again.`);
}

/** USDC has six decimals on every EVM chain Veltrin uses. */
export function usdcUnits(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0").slice(0, 6) || "0");
}
