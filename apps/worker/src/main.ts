import { Keypair } from "@stellar/stellar-sdk";
import { requireEnv } from "@veltrin/chains/util";
import { testnetHistory } from "./chain-history.ts";
import { connect, migrate } from "@veltrin/store/database";
import { relaysOutsideApp } from "@veltrin/store/transfers";
import type { Hex } from "viem";
import { testnetRepayPorts } from "./repay-chain.ts";
import { testnetScheduledPorts } from "./scheduled-chain.ts";
import { keeperRent } from "./stellar.ts";
import { testnetBurns, testnetPorts } from "./testnet.ts";
import { run, type Log } from "./worker.ts";

const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const schedulerSecret = process.env.SCHEDULER_SECRET;
const scheduler = schedulerSecret ? Keypair.fromSecret(schedulerSecret) : null;
/** Only smart accounts' rules with the vault policy on them name this key, so it can do nothing else. Unset, those rules wait. */
const repaying = scheduler ? testnetRepayPorts(scheduler, keeper.publicKey(), `${requireEnv("API_URL")}/relay`) : undefined;
const paying = scheduler ? testnetScheduledPorts(scheduler, keeper.publicKey(), requireEnv("API_URL")) : undefined;
const accounts = (process.env.FOLLOW_ACCOUNTS ?? "").split(",").map((account) => account.trim()).filter(Boolean);

const log: Log = (event, detail) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), worker: process.pid, event, ...detail }));

const sql = connect(requireEnv("DATABASE_URL"));
const ports = {
  ...testnetPorts(keeper, requireEnv("BASE_SECRET") as Hex),
  relaysOutsideApp: (vault: string, since: Date, except: string) => relaysOutsideApp(sql, vault, since, except),
};
const applied = await migrate(sql);
if (applied.length > 0) log("migrated", { applied });

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());

log("started", { repaying: Boolean(repaying), paying: Boolean(paying) });
await run(sql, ports, log, stop.signal, { following: { history: testnetHistory(keeper), accounts }, discovering: testnetBurns(), renewing: keeperRent(keeper), repaying, paying });
await sql.end();
log("stopped", {});
