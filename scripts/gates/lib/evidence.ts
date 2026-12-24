import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const DIRECTORY = fileURLToPath(new URL("../../../evidence/", import.meta.url));

const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();

/** The commit whose code ran, and whether code outside `evidence/` had uncommitted changes when it did. */
function provenance(): { commit: string; uncommittedChanges: boolean } {
  return { commit: git("rev-parse", "HEAD"), uncommittedChanges: git("status", "--porcelain", "--", ".", ":!evidence") !== "" };
}

/** Writes what a gate observed. Amounts stay exact: bigints become decimal strings. */
export async function record(gate: string, observed: Record<string, unknown>, folder = "gate-zero"): Promise<void> {
  const body = { gate, network: "testnet", recordedAt: new Date().toISOString(), ...provenance(), ...observed };
  const json = JSON.stringify(body, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2);
  await mkdir(`${DIRECTORY}${folder}`, { recursive: true });
  await writeFile(`${DIRECTORY}${folder}/${gate}.json`, `${json}\n`);
  console.log(json);
}
