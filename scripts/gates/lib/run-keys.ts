/**
 * Keeps a gate run's throwaway keys on disk while it runs, so a run that dies part way can still be
 * swept back into the project's owner account by `scripts/sweep-gate-keys.ts`. The file sits under
 * internal/, which git ignores, only its owner can read it, and it's deleted once the run's cleanup
 * has succeeded. A key lost with a crashed process takes whatever it holds with it.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import type { Keypair } from "@stellar/stellar-sdk";

export const RUN_KEYS_DIR = fileURLToPath(new URL("../../../internal/gate-keys/", import.meta.url));

/** The smart account and vault a run made, and which of its signers can empty them under which rule. */
export interface Held {
  wallet: string;
  vault: string;
  signer: string;
  rule: number;
  /** The signer's rule covers only the account itself, as a recovery key's does, so it first adds itself a rule over every call. */
  escalate?: boolean;
}

export interface RunKeysFile {
  gate: string;
  startedAt: string;
  owner: string;
  feeKey: string;
  signers: Record<string, string>;
  held?: Held;
}

export interface RunKeys {
  path: string;
  /** Adds what the run now holds, as soon as it exists, with the key that empties it when the run only made that key part way. */
  holds(held: Held, signer?: Keypair): void;
  /** Deletes the file. Only for a run whose cleanup succeeded. */
  release(): void;
}

/** Writes the run's keys before any of them holds anything, so the file exists before the first transfer lands. */
export function keepRunKeys(gate: string, owner: string, feeKey: Keypair, signers: Record<string, Keypair>, dir = RUN_KEYS_DIR): RunKeys {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const startedAt = new Date().toISOString();
  const path = `${dir}${basename(gate, ".ts")}-${startedAt.replace(/[:.]/g, "")}.json`;
  const contents: RunKeysFile = {
    gate,
    startedAt,
    owner,
    feeKey: feeKey.secret(),
    signers: Object.fromEntries(Object.entries(signers).map(([name, key]) => [name, key.secret()])),
  };
  const write = (): void => writeFileSync(path, `${JSON.stringify(contents, null, 2)}\n`, { mode: 0o600 });
  write();
  return {
    path,
    holds(held, signer) {
      contents.held = held;
      if (signer) contents.signers[held.signer] = signer.secret();
      write();
    },
    release() {
      rmSync(path);
    },
  };
}

/** Every run whose keys are still on disk: one that is running, or one whose cleanup didn't finish. */
export function leftoverRuns(dir = RUN_KEYS_DIR): { path: string; run: RunKeysFile }[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => ({ path: `${dir}${name}`, run: JSON.parse(readFileSync(`${dir}${name}`, "utf8")) as RunKeysFile }));
}
