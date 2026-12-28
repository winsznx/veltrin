import { readFile } from "node:fs/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { vaultOf } from "@veltrin/chains/addresses";
import { VAULT_WASM } from "@veltrin/chains/network";
import { contractWasm } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";

/** Ends the name of each evidence file a run writes, so runs against every vault code sit side by side. */
export const RUN = VAULT_WASM.slice(0, 12);

/**
 * The owner's vault at the current salt, on the pool new vaults go on, as `scripts/deploy.ts` recorded
 * it for this tree's vault code, checked to run that code still.
 */
export async function deployedVault(): Promise<string> {
  const vault = vaultOf(Keypair.fromSecret(requireEnv("OWNER_SECRET")).publicKey());
  const deploy: { vault: { address: string } } = JSON.parse(await readFile(new URL(`../../../evidence/deploy/vault-${RUN}-${vault.slice(0, 8)}.json`, import.meta.url), "utf8"));
  assert(deploy.vault.address === vault, `the deploy record names ${deploy.vault.address}, not the owner's vault ${vault}`);
  assert((await contractWasm(vault)) === VAULT_WASM, `${vault} doesn't run the vault code this tree builds`);
  return vault;
}
