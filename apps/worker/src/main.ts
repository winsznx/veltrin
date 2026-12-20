import { Keypair } from "@stellar/stellar-sdk";
import { fetchMessages, reattest } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { requireEnv } from "@veltrin/chains/util";
import { connect, migrate } from "@veltrin/store/database";
import type { Hex } from "viem";
import { baseChain } from "./base.ts";
import type { Ports } from "./ports.ts";
import { stellarChain, vaultAllocator } from "./stellar.ts";
import { run, type Log } from "./worker.ts";

const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const chains = new Map([
  [STELLAR.domain, stellarChain(keeper)],
  [BASE_SEPOLIA.domain, baseChain(requireEnv("BASE_SECRET") as Hex)],
] as const);

const ports: Ports = {
  chain(domain) {
    const chain = chains.get(domain as typeof STELLAR.domain | typeof BASE_SEPOLIA.domain);
    if (!chain) throw new Error(`no adapter for CCTP domain ${domain}`);
    return chain;
  },
  allocator: vaultAllocator(keeper),
  messages: ({ sourceDomain, sourceTx }) => fetchMessages(sourceDomain, sourceTx),
  reattest,
};

const log: Log = (event, detail) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), worker: process.pid, event, ...detail }));

const sql = connect(requireEnv("DATABASE_URL"));
const applied = await migrate(sql);
if (applied.length > 0) log("migrated", { applied });

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

log("started", {});
await run(sql, ports, log, stop.signal);
await sql.end();
log("stopped", {});
