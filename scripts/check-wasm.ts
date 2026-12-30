/**
 * Builds the contracts from this tree and checks that the code new vaults are deployed with, and the code the demo
 * vault `scripts/deploy.ts` recorded, that vault's invoice address and the vault policy run on testnet, is exactly
 * what this tree builds. Needs no keys.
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
const LIVE_VAULT = deployed.vault.address;
const LIVE_COLLECTION = deployed.collection.address;

const sha256 = async (file: string): Promise<string> => createHash("sha256").update(await readFile(new URL(file, BUILT))).digest("hex");

execFileSync("pnpm", ["build:contracts"], { stdio: "inherit" });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.lock", "Cargo.toml", "rust-toolchain.toml"], { encoding: "utf8" }).trim() !== "";

const rows: { what: string; expected: string; found: string }[] = [
  { what: "vault built from this tree", expected: VAULT_WASM, found: await sha256("veltrin_vault.wasm") },
  { what: "collection built from this tree", expected: COLLECTION_WASM, found: await sha256("veltrin_collection.wasm") },
  { what: "vault policy built from this tree", expected: VAULT_POLICY_WASM, found: await sha256("veltrin_vault_policy.wasm") },
  { what: `live vault ${LIVE_VAULT}`, expected: VAULT_WASM, found: await contractWasm(LIVE_VAULT) },
  { what: `its invoice address ${LIVE_COLLECTION}`, expected: COLLECTION_WASM, found: await contractWasm(LIVE_COLLECTION) },
  { what: `live vault policy ${VAULT_POLICY}`, expected: VAULT_POLICY_WASM, found: await contractWasm(VAULT_POLICY) },
];

for (const { what, expected, found } of rows) console.log(`${found === expected ? "ok  " : "DIFF"} ${found} ${what}`);
console.log(`built at ${commit}${dirty ? " with uncommitted contract changes" : ""}`);
if (rows.some(({ expected, found }) => expected !== found)) {
  console.error("The code differs from what this tree builds.");
  process.exit(1);
}
