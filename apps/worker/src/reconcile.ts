/** Re-checks every finished transfer on chain. Reads only, and exits with 1 if anything disagrees. */
import { Keypair } from "@stellar/stellar-sdk";
import { requireEnv } from "@veltrin/chains/util";
import { connect } from "@veltrin/store/database";
import { listReconciled } from "@veltrin/store/transfers";
import type { Hex } from "viem";
import { audit } from "./audit.ts";
import { testnetPorts } from "./testnet.ts";

const ports = testnetPorts(Keypair.fromSecret(requireEnv("KEEPER_SECRET")), requireEnv("BASE_SECRET") as Hex);
const sql = connect(requireEnv("DATABASE_URL"));

const audits = [];
for (const transfer of await listReconciled(sql)) audits.push(await audit(transfer, ports));
await sql.end();

const disagreeing = audits.filter(({ mismatches }) => mismatches.length > 0);
const forgotten = audits.filter((entry) => entry.forgotten.length > 0);
console.log(JSON.stringify({ checked: audits.length, disagreeing, forgotten }, null, 2));
process.exitCode = disagreeing.length > 0 ? 1 : 0;
