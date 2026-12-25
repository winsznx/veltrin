/**
 * Proves the demo's activity shows what happens on chain, not only what went through the app.
 *
 * The owner signs one payout straight to the vault, the way any Stellar wallet could, and a stranger
 * sends a call the vault refuses. Neither touches the API. The gate then waits until the deployed
 * API's activity, which /demo renders, lists both, marked as made outside the app, then until the
 * worker has followed the payout to its mint, and checks that /demo's own code reads this vault.
 *
 *   VELTRIN_API=https://api.veltrin.xyz VELTRIN_SITE=https://veltrin.xyz pnpm gate scripts/gates/outside-app.ts
 */
import { Keypair } from "@stellar/stellar-sdk";
import { forwardFee } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { arg, invoke, invokeUnchecked, summarize, type Call } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { payoutArg, toStellarUnits, vaultRead } from "@veltrin/chains/vault";
import { FINALITY } from "@veltrin/domain/finality";
import { record } from "./lib/evidence.ts";
import { deployedVault, RUN } from "./lib/vault.ts";

/** What reaches the demo payer's own Base address, six decimals, so the payout tops its balance back up. */
const NET = 1_000_000n;
const RECIPIENT = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";
const POLL_MS = 5_000;
const TIMEOUT_MS = 10 * 60_000;

interface Entry {
  kind: "transfer" | "payout" | "refusal";
  id: string;
  madeOutsideApp: boolean;
  createdAt: string;
  /** A refusal's own transaction. */
  transaction?: { hash: string; url: string };
  /** A payment's, once the worker follows it. */
  transactions?: { burn: { hash: string }; mint: { hash: string; url: string } | null };
  funds?: string;
  sent?: string | null;
  delivered?: string | null;
  fee?: string | null;
}

const isPayout = (entry: Entry, hash: string) => entry.kind === "transfer" && entry.transactions?.burn.hash === hash;

const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const site = requireEnv("VELTRIN_SITE").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("STRANGER_SECRET"));
const vault = await deployedVault();

const fee = await forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, FINALITY.standard.threshold);
const burn = toStellarUnits(NET + fee);
const cash = await vaultRead<bigint>(owner, vault, "cash");
assert(cash >= burn, `the vault holds ${cash} in cash and the payout needs ${burn}`);

const payout = await invoke(owner, {
  contract: vault,
  method: "pay_out",
  args: [payoutArg({ amount: burn, maxFee: toStellarUnits(fee), domain: BASE_SEPOLIA.domain, recipient: RECIPIENT, forward: true })],
});
assert(payout.status === "SUCCESS", `pay_out ${payout.hash} failed`);
assert(
  payout.events.some(({ contract, topics }) => contract === vault && topics[0] === "paid_out"),
  `pay_out ${payout.hash} published no PaidOut event`,
);
console.log(`direct payout ${payout.hash}`);

const withdraw = (amount: bigint): Call => ({ contract: vault, method: "withdraw_cash", args: [arg.i128(amount)] });
const refusal = await invokeUnchecked(stranger, withdraw(1n), withdraw(1n));
assert(refusal.status === "FAILED", `the stranger's withdraw_cash ${refusal.hash} must fail`);
console.log(`refusal ${refusal.hash}`);

const sentAt = performance.now();
const activity = async (): Promise<Entry[]> => {
  const response = await fetch(`${api}/vaults/${vault}/activity`);
  assert(response.ok, `the activity answered ${response.status}`);
  return (await response.json()) as Entry[];
};
let found: { payout: Entry; refusal: Entry } | undefined;
while (!found) {
  assert(performance.now() - sentAt < TIMEOUT_MS, `the activity didn't list both within ${TIMEOUT_MS / 1000} s`);
  await sleep(POLL_MS);
  const entries = await activity();
  const listedPayout = entries.find((entry) => isPayout(entry, payout.hash));
  const listedRefusal = entries.find((entry) => entry.kind === "refusal" && entry.id === refusal.hash);
  if (listedPayout && listedRefusal) found = { payout: listedPayout, refusal: listedRefusal };
}
assert(found.payout.madeOutsideApp && found.refusal.madeOutsideApp, "both must be marked as made outside the app");
const listedAfterMs = Math.round(performance.now() - sentAt);
console.log(`listed after ${listedAfterMs} ms`);

let delivered: Entry | undefined;
while (!delivered) {
  assert(performance.now() - sentAt < TIMEOUT_MS, `the payout wasn't delivered within ${TIMEOUT_MS / 1000} s`);
  await sleep(POLL_MS);
  const entry = (await activity()).find((candidate) => isPayout(candidate, payout.hash));
  assert(entry?.funds !== "needs_attention", `the payout needs attention: ${JSON.stringify(entry)}`);
  if (entry?.funds === "delivered" && entry.transactions?.mint) delivered = entry;
}
const deliveredAfterMs = Math.round(performance.now() - sentAt);
assert(delivered.delivered !== null && delivered.fee !== null, "a delivered payout shows what arrived and Circle's fee");
console.log(`delivered ${delivered.delivered} after ${deliveredAfterMs} ms, fee ${delivered.fee}`);

const page = await fetch(`${site}/demo`);
assert(page.ok, `/demo answered ${page.status}`);
const scripts = [...(await page.text()).matchAll(/<script[^>]+src="([^"]+)"/g)].map(([, src]) => new URL(src!, site).href);
const bundles = await Promise.all(scripts.map(async (src) => (await fetch(src)).text()));
assert(
  bundles.some((code) => code.includes(vault)),
  `/demo's code doesn't name ${vault}`,
);
console.log(`/demo reads ${vault}`);

await record(
  `outside-app-${RUN}`,
  {
    vault,
    api,
    site,
    meaning:
      "Two calls made straight to the vault, outside the app: the owner's payout and a stranger's refused withdrawal. `listed` is how each first showed in the deployed API's activity, which /demo renders, and `delivered` is the payout once the worker followed it to its mint. Both durations count from the refusal landing.",
    payout: { ...summarize(payout), recipient: RECIPIENT, net: NET, maxFee: toStellarUnits(fee), burned: burn, destination: BASE_SEPOLIA.key },
    refusal: { ...summarize(refusal), call: "withdraw_cash", signer: stranger.publicKey() },
    listed: found,
    listedAfterMs,
    delivered,
    deliveredAfterMs,
  },
  "activity",
);
