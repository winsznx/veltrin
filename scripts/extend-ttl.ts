/**
 * Keeps every contract Veltrin relies on from being archived: each vault build's code, the
 * collection code and the vault policy's code, and the instance of every vault, collection and
 * other contract `evidence/` names by address, and the pool new vaults borrow from and the oracle that
 * prices it, with their code. The worker renews the invoices people open from its own table.
 *
 * Restores what is already archived, then extends only entries due within RENEW_WITHIN_LEDGERS, paid by the keeper, and records the
 * live-until ledger of each before and after in evidence/rent/, one file per run.
 *
 *   pnpm gate scripts/extend-ttl.ts [extra contract ids...]
 */
import { readdir, readFile } from "node:fs/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { BLEND_POOL, BROKEN_SALE_VAULT_WASM, COLLECTION_WASM, FIRST_COLLECTION_WASM, FIRST_VAULT_WASM, SALE_VAULT_WASM, VAULT_POLICY_WASM, VAULT_WASM } from "@veltrin/chains/network";
import { codeEntry, extendTo, instanceEntry, liveUntil, restore, type RentEntry } from "@veltrin/chains/rent";
import { contractWasm, server, summarize } from "@veltrin/chains/stellar";
import { requireEnv } from "@veltrin/chains/util";
import { record } from "./gates/lib/evidence.ts";

/** Ledgers close about every five seconds. */
const LEDGERS_PER_DAY = 17_280;
const RENEW_WITHIN_LEDGERS = 60 * LEDGERS_PER_DAY;
const EXTEND_TO_LEDGERS = 90 * LEDGERS_PER_DAY;
/** Entries per transaction, well inside the read footprint limit. */
const BATCH = 20;
const EVIDENCE = new URL("../evidence/", import.meta.url);
const CONTRACT = /"(?:collection|address)": "(C[A-Z2-7]{55})"/g;

const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));

async function contractsInEvidence(): Promise<string[]> {
  const files = (await readdir(EVIDENCE, { recursive: true })).filter((file) => file.endsWith(".json"));
  const found = new Set<string>();
  for (const file of files) {
    for (const [, id] of (await readFile(new URL(file, EVIDENCE), "utf8")).matchAll(CONTRACT)) found.add(id!);
  }
  return [...found];
}

/** The oracle aggregator the active pool is priced by, as evidence/blend/official-pool-v2.1.json records it. */
const ORACLE = "CC3HDO7LLSKTRECNDTDROK7HY6ODAWUTJZL6WWCMO5PA5SHLTPSOASQB";

const contracts = new Set([BLEND_POOL, ORACLE, ...(process.env.VAULT_ID ? [process.env.VAULT_ID] : []), ...(await contractsInEvidence()), ...process.argv.slice(2)]);
const entries: RentEntry[] = [
  codeEntry("vault code", VAULT_WASM),
  codeEntry("collection code", COLLECTION_WASM),
  codeEntry("first vault code", FIRST_VAULT_WASM),
  codeEntry("first collection code", FIRST_COLLECTION_WASM),
  codeEntry("broken sale vault code", BROKEN_SALE_VAULT_WASM),
  codeEntry("first working sale vault code", SALE_VAULT_WASM),
  codeEntry("vault policy code", VAULT_POLICY_WASM),
  codeEntry("active pool code", await contractWasm(BLEND_POOL)),
  codeEntry("oracle aggregator code", await contractWasm(ORACLE)),
  ...[...contracts].map((id) => instanceEntry(id, id)),
];

const { sequence } = await server.getLatestLedger();
const before = await liveUntil(entries);
const archived = entries.filter((_, index) => before[index] !== null && before[index]! < sequence);
const restorations = [];
for (let start = 0; start < archived.length; start += BATCH) {
  const batch = archived.slice(start, start + BATCH);
  const receipt = await restore({ signer: keeper }, batch);
  restorations.push({ entries: batch.map(({ label }) => label), ...summarize(receipt) });
}
const due = entries.filter((_, index) => before[index] !== null && before[index]! - sequence < RENEW_WITHIN_LEDGERS);

const extensions = [];
for (let start = 0; start < due.length; start += BATCH) {
  const batch = due.slice(start, start + BATCH);
  const receipt = await extendTo({ signer: keeper }, batch, EXTEND_TO_LEDGERS);
  extensions.push({ entries: batch.map(({ label }) => label), ...summarize(receipt) });
}

const after = await liveUntil(entries);
await record(
  `extend-${new Date().toISOString().slice(0, 16).replace(":", "")}Z`,
  {
    ledger: sequence,
    renewWithinLedgers: RENEW_WITHIN_LEDGERS,
    extendToLedgers: EXTEND_TO_LEDGERS,
    entries: entries.map(({ label }, index) => ({
      entry: label,
      liveUntilBefore: before[index],
      liveUntilAfter: after[index],
      daysLeft: after[index] === null ? null : Math.floor((after[index]! - sequence) / LEDGERS_PER_DAY),
    })),
    restorations,
    extensions,
  },
  "rent",
);
