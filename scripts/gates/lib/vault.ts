import { readFile } from "node:fs/promises";
import { VAULT_WASM } from "@veltrin/chains/network";
import { contractWasm } from "@veltrin/chains/stellar";
import { assert } from "@veltrin/chains/util";

/** Ends the name of each evidence file a run writes, so runs against every vault code sit side by side. */
export const RUN = VAULT_WASM.slice(0, 12);

/** The vault `scripts/deploy.ts` recorded for this tree's vault code, checked to run that code still. */
export async function deployedVault(): Promise<string> {
  const deploy: { vault: { address: string } } = JSON.parse(await readFile(new URL(`../../../evidence/deploy/vault-${RUN}.json`, import.meta.url), "utf8"));
  const vault = deploy.vault.address;
  assert((await contractWasm(vault)) === VAULT_WASM, `${vault} doesn't run the vault code this tree builds`);
  return vault;
}
