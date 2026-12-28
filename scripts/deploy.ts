/**
 * Builds the contracts from this checkout, deploys a vault and one collection for the owner in
 * `.env` from that wasm, and records both hashes, the source commit and every transaction in
 * `evidence/deploy/vault-<code>-<vault>.json`, never over an earlier record. It builds itself so a wasm left in `target/` by an uncommitted tree can't be
 * deployed under a commit that doesn't build it, which once happened (see BROKEN_SALE_VAULT_WASM).
 *
 *   pnpm gate scripts/deploy.ts
 */
import { existsSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { invoiceKey, vaultOf } from "@veltrin/chains/addresses";
import { BLEND_POOL, COLLECTION_WASM, SOROSWAP, STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation, ownerCall } from "@veltrin/chains/owner";
import { contractExists, invoke, summarize } from "@veltrin/chains/stellar";
import { requireEnv } from "@veltrin/chains/util";
import { buildCommitted, builtCode, sendAs, uploadCode } from "./gates/lib/code.ts";
import { record } from "./gates/lib/evidence.ts";

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));

const commit = buildCommitted();
const code = [
  await uploadCode(owner, "vault", await builtCode("veltrin_vault.wasm", VAULT_WASM)),
  await uploadCode(owner, "collection", await builtCode("veltrin_collection.wasm", COLLECTION_WASM)),
];

const vault = vaultOf(owner.publicKey());
const recordName = `vault-${VAULT_WASM.slice(0, 12)}-${vault.slice(0, 8)}`;
if (existsSync(new URL(`../evidence/deploy/${recordName}.json`, import.meta.url))) {
  throw new Error(`evidence/deploy/${recordName}.json already records this vault, and a deploy record is never overwritten`);
}
const deployed = (await contractExists(vault)) ? "already deployed" : summarize(await sendAs(owner, deployVaultOperation(owner.publicKey())));

const invoice = invoiceKey(`deploy check ${commit}`);
const opened = await invoke(owner, ownerCall(owner.publicKey(), vault, { kind: "open_collection", invoice }));

await record(
  recordName,
  {
    builtFrom: { commit, stellarCli: "30.0.1", command: "pnpm build:contracts" },
    code,
    vault: { address: vault, owner: owner.publicKey(), deploy: deployed },
    config: { pool: BLEND_POOL, usdc: STELLAR.usdc, messenger: STELLAR.messenger, router: SOROSWAP.router, collectionWasm: COLLECTION_WASM },
    collection: { address: opened.result, invoice: Buffer.from(invoice).toString("hex"), open: summarize(opened) },
    check: "stellar contract fetch --id <vault> --network testnet | shasum -a 256",
  },
  "deploy",
);
