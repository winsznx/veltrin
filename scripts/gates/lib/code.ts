import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { BASE_FEE, Operation, TransactionBuilder, xdr, type Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { server, submit, summarize, type Receipt } from "@veltrin/chains/stellar";

const BUILT = new URL("../../../target/wasm32v1-none/release/", import.meta.url);

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

/**
 * Builds the contracts from this checkout with Stellar CLI 30.0.1 and returns the commit they were built from. Refuses when
 * the contract sources have uncommitted changes, so a wasm can't be deployed under a commit that
 * doesn't build it, which once happened (see BROKEN_SALE_VAULT_WASM).
 */
export function buildCommitted(): string {
  if (git("status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml")) {
    throw new Error("the contract sources have uncommitted changes, so no commit would match this wasm");
  }
  const commit = git("rev-parse", "HEAD");
  execFileSync("node", [new URL("../../check-stellar-cli.ts", import.meta.url).pathname, "--exact"], { stdio: "inherit" });
  execFileSync("pnpm", ["build:contracts"], { stdio: "inherit" });
  return commit;
}

/** The wasm `file` the build wrote, refused unless it hashes to `expected`. */
export async function builtCode(file: string, expected: string): Promise<{ bytes: Buffer; hash: string }> {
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

/** Sends one operation with `signer` as the source and only signer, and throws unless it succeeds. */
export async function sendAs(signer: Keypair, operation: xdr.Operation): Promise<Receipt> {
  const account = await server.getAccount(signer.publicKey());
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(operation)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(built);
  prepared.sign(signer);
  const receipt = await submit(prepared);
  if (receipt.status !== "SUCCESS") throw new Error(`${receipt.hash} ended ${receipt.status}`);
  return receipt;
}

/** Uploads `bytes` unless code with its hash is already on chain, and says which happened. */
export async function uploadCode(
  signer: Keypair,
  name: string,
  { bytes, hash }: { bytes: Buffer; hash: string },
): Promise<{ name: string; hash: string; bytes?: number; upload: string | ReturnType<typeof summarize> }> {
  if (await codeIsOnChain(hash)) return { name, hash, upload: "already on chain" };
  const receipt = await sendAs(signer, Operation.uploadContractWasm({ wasm: bytes }));
  return { name, hash, bytes: bytes.length, upload: summarize(receipt) };
}
