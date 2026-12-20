import { Keypair } from "@stellar/stellar-sdk";
import { requireEnv } from "@veltrin/chains/util";
import { connect, migrate } from "@veltrin/store/database";
import type { Hex } from "viem";
import { testnetPorts } from "./testnet.ts";
import { run, type Log } from "./worker.ts";

const ports = testnetPorts(Keypair.fromSecret(requireEnv("KEEPER_SECRET")), requireEnv("BASE_SECRET") as Hex);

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
