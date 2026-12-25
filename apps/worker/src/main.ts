import { Keypair } from "@stellar/stellar-sdk";
import { requireEnv } from "@veltrin/chains/util";
import { testnetHistory } from "./chain-history.ts";
import { connect, migrate } from "@veltrin/store/database";
import type { Hex } from "viem";
import { testnetPorts } from "./testnet.ts";
import { run, type Log } from "./worker.ts";

const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const ports = testnetPorts(keeper, requireEnv("BASE_SECRET") as Hex);
const accounts = (process.env.FOLLOW_ACCOUNTS ?? "").split(",").map((account) => account.trim()).filter(Boolean);

const log: Log = (event, detail) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), worker: process.pid, event, ...detail }));

const sql = connect(requireEnv("DATABASE_URL"));
const applied = await migrate(sql);
if (applied.length > 0) log("migrated", { applied });

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

log("started", {});
await run(sql, ports, log, stop.signal, { following: { history: testnetHistory(keeper), accounts } });
await sql.end();
log("stopped", {});
