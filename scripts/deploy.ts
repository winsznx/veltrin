/**
 * Builds the contracts from this checkout, deploys a vault and one collection for the owner in
 * `.env` from that wasm, and records both hashes, the source commit and every transaction in
 * `evidence/deploy/vault-<code>-<vault>.json`, never over an earlier record. It builds itself so a wasm left in `target/` by an uncommitted tree can't be
 * deployed under a commit that doesn't build it, which once happened (see BROKEN_SALE_VAULT_WASM).
 *
 *   pnpm gate scripts/deploy.ts
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { BASE_FEE, Keypair, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { invoiceKey, vaultOf } from "@veltrin/chains/addresses";
import { BLEND_POOL, COLLECTION_WASM, SOROSWAP, STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation, ownerCall } from "@veltrin/chains/owner";
import { contractExists, invoke, server, submit, summarize, type Receipt } from "@veltrin/chains/stellar";
import { requireEnv } from "@veltrin/chains/util";
import { record } from "./gates/lib/evidence.ts";

const BUILT = new URL("../target/wasm32v1-none/release/", import.meta.url);
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

async function builtHash(file: string, expected: string): Promise<{ bytes: Buffer; hash: string }> {
  const bytes = await readFile(new URL(file, BUILT));
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== expected) {
    throw new Error(`${file} builds to ${hash}, but packages/chains/src/network.ts expects ${expected}. Check the Stellar CLI is 30.0.1, or update network.ts.`);
  }
  return { bytes, hash };
}

async function codeIsOnChain(hash: string): Promise<boolean> {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));
  return (await server.getLedgerEntries(key)).entries.length > 0;
}

async function send(operation: xdr.Operation): Promise<Receipt> {
  const account = await server.getAccount(owner.publicKey());
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(operation)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(built);
  prepared.sign(owner);
  const receipt = await submit(prepared);
  if (receipt.status !== "SUCCESS") throw new Error(`${receipt.hash} ended ${receipt.status}`);
  return receipt;
}

async function upload(name: string, bytes: Buffer, hash: string) {
  if (await codeIsOnChain(hash)) return { name, hash, upload: "already on chain" };
  const receipt = await send(Operation.uploadContractWasm({ wasm: bytes }));
  return { name, hash, bytes: bytes.length, upload: summarize(receipt) };
}

if (git("status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml")) {
  throw new Error("the contract sources have uncommitted changes, so no commit would match this wasm");
}
const commit = git("rev-parse", "HEAD");
execFileSync("pnpm", ["build:contracts"], { stdio: "inherit" });

const vaultCode = await builtHash("veltrin_vault.wasm", VAULT_WASM);
const collectionCode = await builtHash("veltrin_collection.wasm", COLLECTION_WASM);
const code = [await upload("vault", vaultCode.bytes, vaultCode.hash), await upload("collection", collectionCode.bytes, collectionCode.hash)];

const vault = vaultOf(owner.publicKey());
const recordName = `vault-${VAULT_WASM.slice(0, 12)}-${vault.slice(0, 8)}`;
if (existsSync(new URL(`../evidence/deploy/${recordName}.json`, import.meta.url))) {
  throw new Error(`evidence/deploy/${recordName}.json already records this vault, and a deploy record is never overwritten`);
}
const deployed = (await contractExists(vault)) ? "already deployed" : summarize(await send(deployVaultOperation(owner.publicKey())));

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
