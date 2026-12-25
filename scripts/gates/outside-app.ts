/**
 * Proves the demo's activity shows what happens on chain, not only what went through the app.
 *
 * The owner signs one payout straight to the vault, the way any Stellar wallet could, and a stranger
 * sends a call the vault refuses. Neither touches the API. The gate then waits until the deployed
 * API's activity, which /demo renders, lists both, marked as made outside the app, and checks that
 * /demo's own code reads this vault.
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
const TIMEOUT_MS = 5 * 60_000;

interface Entry {
  kind: "transfer" | "payout" | "refusal";
  id: string;
  madeOutsideApp: boolean;
  createdAt: string;
  transaction?: { hash: string; url: string };
}

const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const site = requireEnv("VELTRIN_SITE").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("PAYER_SECRET"));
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
let found: { payout: Entry; refusal: Entry } | undefined;
while (!found) {
  assert(performance.now() - sentAt < TIMEOUT_MS, `the activity didn't list both within ${TIMEOUT_MS / 1000} s`);
  await sleep(POLL_MS);
  const response = await fetch(`${api}/vaults/${vault}/activity`);
  assert(response.ok, `the activity answered ${response.status}`);
  const activity = (await response.json()) as Entry[];
  const listedPayout = activity.find((entry) => entry.kind === "payout" && entry.transaction?.hash === payout.hash);
  const listedRefusal = activity.find((entry) => entry.kind === "refusal" && entry.id === refusal.hash);
  if (listedPayout && listedRefusal) found = { payout: listedPayout, refusal: listedRefusal };
}
assert(found.payout.madeOutsideApp && found.refusal.madeOutsideApp, "both must be marked as made outside the app");
const listedAfterMs = Math.round(performance.now() - sentAt);

const page = await fetch(`${site}/demo`);
assert(page.ok, `/demo answered ${page.status}`);
const scripts = [...(await page.text()).matchAll(/<script[^>]+src="([^"]+)"/g)].map(([, src]) => new URL(src!, site).href);
const bundles = await Promise.all(scripts.map(async (src) => (await fetch(src)).text()));
assert(
  bundles.some((code) => code.includes(vault)),
  `/demo's code doesn't name ${vault}`,
);
console.log(`listed after ${listedAfterMs} ms, and /demo reads ${vault}`);

await record(
  `outside-app-${RUN}`,
  {
    vault,
    api,
    site,
    meaning:
      "Two calls made straight to the vault, outside the app: the owner's payout and a stranger's refused withdrawal. `listed` is how each showed in the deployed API's activity, which /demo renders. `listedAfterMs` counts from the refusal landing to both being listed.",
    payout: { ...summarize(payout), recipient: RECIPIENT, net: NET, maxFee: toStellarUnits(fee), burned: burn, destination: BASE_SEPOLIA.key },
    refusal: { ...summarize(refusal), call: "withdraw_cash", signer: stranger.publicKey() },
    listed: found,
    listedAfterMs,
  },
  "activity",
);
