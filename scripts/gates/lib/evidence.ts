import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const DIRECTORY = fileURLToPath(new URL("../../../evidence/", import.meta.url));

/** Writes what a gate observed. Amounts stay exact: bigints become decimal strings. */
export async function record(gate: string, observed: Record<string, unknown>, folder = "gate-zero"): Promise<void> {
  const body = { gate, network: "testnet", recordedAt: new Date().toISOString(), ...observed };
  const json = JSON.stringify(body, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2);
  await mkdir(`${DIRECTORY}${folder}`, { recursive: true });
  await writeFile(`${DIRECTORY}${folder}/${gate}.json`, `${json}\n`);
  console.log(json);
}
