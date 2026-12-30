/**
 * Builds the contracts from this tree and checks that the code new vaults are deployed with, and the code the demo
 * vault `scripts/deploy.ts` recorded, that vault's invoice address and the vault policy run on testnet, is exactly
 * what this tree builds. Needs no keys.
 *
 * Rust's output for the vault and the policy depends on the machine that builds them. The deployed code
 * was built on a Mac with Apple silicon, and only that gives its exact bytes. Linux on x64 gives others of
 * the same size, the same every time, so there the build is held to those instead.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { COLLECTION_WASM, DEMO_VAULT, VAULT_POLICY, VAULT_POLICY_WASM, VAULT_WASM } from "@veltrin/chains/network";
import { contractWasm } from "@veltrin/chains/stellar";

const BUILT = new URL("../target/wasm32v1-none/release/", import.meta.url);
const deployed: { vault: { address: string }; collection: { address: string } } = JSON.parse(
  await readFile(new URL(`../evidence/deploy/vault-${VAULT_WASM.slice(0, 12)}-${DEMO_VAULT.slice(0, 8)}.json`, import.meta.url), "utf8"),
);
/** What this tree builds on each platform it's been built on, by Node's names for them. */
const BUILDS: Record<string, { vault: string; policy: string }> = {
  "darwin-arm64": { vault: VAULT_WASM, policy: VAULT_POLICY_WASM },
  "linux-x64": {
    vault: "47b1064a041b970c1b59f92a48fb91bd921cef0d7f374449ed5f5022d1f430a2",
    policy: "62cfe515b7b5016e093e0c0712a4b93156153c5d3cdfcd48a92bcd36b3fb3b0b",
  },
};
const platform = `${process.platform}-${process.arch}`;
const builds = BUILDS[platform] ?? { vault: VAULT_WASM, policy: VAULT_POLICY_WASM };
const LIVE_VAULT = deployed.vault.address;
const LIVE_COLLECTION = deployed.collection.address;

const sha256 = async (file: string): Promise<string> => createHash("sha256").update(await readFile(new URL(file, BUILT))).digest("hex");

execFileSync("pnpm", ["build:contracts"], { stdio: "inherit" });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.lock", "Cargo.toml", "rust-toolchain.toml"], { encoding: "utf8" }).trim() !== "";

const rows: { what: string; expected: string; found: string }[] = [
  { what: "vault built from this tree", expected: builds.vault, found: await sha256("veltrin_vault.wasm") },
  { what: "collection built from this tree", expected: COLLECTION_WASM, found: await sha256("veltrin_collection.wasm") },
  { what: "vault policy built from this tree", expected: builds.policy, found: await sha256("veltrin_vault_policy.wasm") },
  { what: `live vault ${LIVE_VAULT}`, expected: VAULT_WASM, found: await contractWasm(LIVE_VAULT) },
  { what: `its invoice address ${LIVE_COLLECTION}`, expected: COLLECTION_WASM, found: await contractWasm(LIVE_COLLECTION) },
  { what: `live vault policy ${VAULT_POLICY}`, expected: VAULT_POLICY_WASM, found: await contractWasm(VAULT_POLICY) },
];

for (const { what, expected, found } of rows) console.log(`${found === expected ? "ok  " : "DIFF"} ${found} ${what}`);
console.log(`built at ${commit}${dirty ? " with uncommitted contract changes" : ""}`);
if (builds.vault !== VAULT_WASM) {
  console.log(`The vault and the policy build to other bytes on ${platform} than on the Mac with Apple silicon the deployed code came from. CI builds them on both.`);
}
if (rows.some(({ expected, found }) => expected !== found)) {
  console.error(platform in BUILDS ? "The code differs from what this tree builds." : `Nobody has recorded what this tree builds on ${platform}. Build on a Mac with Apple silicon to get the deployed code's bytes.`);
  process.exit(1);
}
