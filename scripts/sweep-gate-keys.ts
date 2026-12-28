/**
 * Returns everything a gate run left behind to the project's owner account. Each gate writes its
 * throwaway keys to internal/gate-keys/ before it funds them and deletes the file once its own cleanup
 * succeeds, so a file still there is a run that died, or one running now: run this only when no gate
 * is running. For each leftover run it empties the run's vault and smart account with the run's own
 * signer, merges the fee key back, and deletes the file only once all of that is done.
 *
 *   pnpm gate scripts/sweep-gate-keys.ts
 */
import { rmSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER } from "@veltrin/chains/network";
import { assert, requireEnv } from "@veltrin/chains/util";
import { accountExists, emptyHeld, feePayer, recoverHeld, retried } from "./gates/lib/policy-run.ts";
import { leftoverRuns, type RunKeysFile } from "./gates/lib/run-keys.ts";

/** XLM a fee key that already merged back is given again, to pay for emptying what its run still holds. */
const REFUND_XLM = "5";

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));

async function sweep(run: RunKeysFile): Promise<void> {
  assert(run.owner === owner.publicKey(), `the run belongs to ${run.owner}, not ${owner.publicKey()}`);
  const fees = feePayer(owner, Keypair.fromSecret(run.feeKey));
  let funded = await accountExists(fees.key.publicKey());
  if (run.held) {
    const held = run.held;
    const secret = run.signers[held.signer];
    assert(secret !== undefined, `the run names ${held.signer} as its vault's signer but kept no such key`);
    if (!funded) {
      console.error(`refunding fee key ${fees.key.publicKey()} in ${await fees.fund(REFUND_XLM)}`);
      funded = true;
    }
    const signer = { verifier: ED25519_VERIFIER, key: Keypair.fromSecret(secret) };
    const empty = held.escalate ? recoverHeld : emptyHeld;
    const emptied = await retried("emptying the vault and the account", () => empty(owner, fees, signer, held.rule, held));
    console.error(`returned ${emptied.returned.xlm} XLM and ${emptied.returned.usdc} USDC, in Stellar's seven decimals, from ${held.wallet} and ${held.vault}`);
  }
  if (funded) console.error(`fee key ${fees.key.publicKey()} merged back in ${await retried("merging the fee key back", () => fees.merge())}`);
}

const runs = leftoverRuns();
if (runs.length === 0) console.error("no leftover gate runs");
let stuck = 0;
for (const { path, run } of runs) {
  console.error(`${run.gate}, started ${run.startedAt}`);
  try {
    await sweep(run);
    rmSync(path);
  } catch (error) {
    stuck++;
    console.error(`${path} stays, since sweeping it failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (stuck > 0) process.exitCode = 1;
