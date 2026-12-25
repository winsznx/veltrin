/**
 * Withdraws pledged XLM from the demo vault through the deployed API, the way the Credit screen does.
 *
 * The screen asks the API to build the withdrawal, the owner's wallet signs it, and the screen hands
 * it back to the API to send. This gate makes the same two calls with the same body and signs with
 * the owner's key in place of the wallet, then reads the vault back from the API and the chain.
 *
 *   VELTRIN_API=https://api.veltrin.xyz pnpm gate scripts/gates/withdraw-collateral.ts 10
 */
import { Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { transactionEvents } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { sign } from "./lib/api.ts";
import { record } from "./lib/evidence.ts";
import { deployedVault, RUN } from "./lib/vault.ts";

interface Position {
  owner: string;
  debt: string;
  health: string | null;
  collateral: { symbol: string; amount: string }[];
}

interface Prepared {
  label: string;
  signer: string;
  transaction: string;
  hash: string;
  validUntil: string;
}

interface Relayed {
  label: string;
  hash: string;
  ledger: number | null;
  confirmed: boolean;
}

const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const amount = process.argv[2] ?? "10";
const vault = await deployedVault();

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const reply = (await response.json()) as T & { error?: string };
  assert(response.ok, `${method} ${path} answered ${response.status}: ${reply.error ?? JSON.stringify(reply)}`);
  return reply;
}

async function nativeBalance(account: string): Promise<string> {
  const response = await fetch(new URL(`/accounts/${account}`, STELLAR.horizonUrl));
  assert(response.ok, `Horizon answered ${response.status} for ${account}`);
  const { balances } = (await response.json()) as { balances: { asset_type: string; balance: string }[] };
  const native = balances.find(({ asset_type }) => asset_type === "native");
  assert(native !== undefined, `${account} has no XLM balance`);
  return native.balance;
}

const pledged = (position: Position) => position.collateral.find(({ symbol }) => symbol === "XLM")?.amount ?? "0";

const before = await call<Position>("GET", `/vaults/${vault}`);
assert(before.owner === owner.publicKey(), `${vault} belongs to ${before.owner}, not this key`);
const walletBefore = await nativeBalance(owner.publicKey());

const body = { action: "withdraw", asset: "XLM", amount };
const prepared = await call<Prepared>("POST", `/vaults/${vault}/transactions`, body);
assert(prepared.signer === owner.publicKey(), `the API asked ${prepared.signer} to sign`);
const relayed = await call<Relayed>("POST", "/transactions", { transaction: sign(prepared.transaction, owner) });
assert(relayed.confirmed && relayed.hash === prepared.hash, `the withdrawal ${relayed.hash} wasn't confirmed`);
console.log(`withdrew ${amount} XLM in ${relayed.hash}`);

const landed = await transactionEvents(relayed.hash);
assert(landed !== undefined, `${relayed.hash} isn't a successful transaction`);
const after = await call<Position>("GET", `/vaults/${vault}`);
const walletAfter = await nativeBalance(owner.publicKey());

await record(
  `withdraw-collateral-${RUN}`,
  {
    vault,
    api,
    meaning:
      "The Credit screen's Withdraw collateral, made through the deployed API: the same request body, the API's own simulation and build, then its relay. The owner's key signed in place of a wallet. `wallet` is the owner's XLM before and after, which also paid the network fee.",
    request: body,
    prepared: { label: prepared.label, signer: prepared.signer, hash: prepared.hash, validUntil: prepared.validUntil },
    relayed,
    url: `https://stellar.expert/explorer/testnet/tx/${relayed.hash}`,
    events: landed.events.map(({ contract, topics, data }) => ({ contract, topics, data })),
    vaultBefore: { collateralXlm: pledged(before), debt: before.debt, health: before.health },
    vaultAfter: { collateralXlm: pledged(after), debt: after.debt, health: after.health },
    wallet: { before: walletBefore, after: walletAfter },
  },
  "payments",
);
