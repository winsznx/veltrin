import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const DIRECTORY = fileURLToPath(new URL("../../../evidence/gate-zero/", import.meta.url));

/** Writes what a gate observed. Amounts stay exact: bigints become decimal strings. */
export async function record(gate: string, observed: Record<string, unknown>): Promise<void> {
  const body = { gate, network: "testnet", recordedAt: new Date().toISOString(), ...observed };
  const json = JSON.stringify(body, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2);
  await mkdir(DIRECTORY, { recursive: true });
  await writeFile(`${DIRECTORY}${gate}.json`, `${json}\n`);
  console.log(json);
}

export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
