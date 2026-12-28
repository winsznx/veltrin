/**
 * Veltrin's Blend pool on Blend's official v2.1 testnet deployment, brought up in one pass: deployed by
 * Blend's own v2.1 pool factory, backed by Blend's own testnet backstop with the BLND:USDC LP tokens the
 * Blend team sent the pool admin for it, and activated as Blend's own test setup does.
 *
 *   pnpm gate scripts/blend-official.ts        reads testnet, checks every contract and the threshold, simulates the deploy; sends nothing
 *   pnpm gate scripts/blend-official.ts --go   sends every step that hasn't happened yet and records them in evidence/blend/
 *
 * The backstop's address is Blend's own published one, NEXT_PUBLIC_BACKSTOP_V2_1 in blend-ui's .env.testnet.
 * The factory, the LP token, BLND and the emitter are read from that backstop's own storage, and every
 * contract's code is checked against Blend's v2.1 hashes before anything is sent.
 *
 * Steps run through Blend's own deploy tooling, blend-utils, unchanged, by `scripts/blend-utils-step.mjs`:
 * setupPool, setupReserve, fund-backstop.js, set-status.js and update-status.js. Each step reads the chain
 * first and is skipped if it already happened, so a run that stops can be run again. The LP tokens go to
 * this pool's backstop and nowhere else.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Address, Contract, Keypair, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { arg, contractExists, contractWasm, read as readAs, server } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { formatUnits } from "@veltrin/domain/units";
import { record } from "./gates/lib/evidence.ts";
import { BLEND_CODE, BLEND_UTILS_COMMIT, meetsThreshold, ORACLE, POOL_SALT, POOL_SETTINGS, poolAddress, REFERENCE_POOL, RESERVES, THRESHOLD } from "./gates/lib/blend-pool.ts";

/** Where Blend publishes its testnet v2.1 backstop, read on 28 Dec 2026. */
const PUBLISHED = {
  repo: "github.com/blend-capital/blend-ui",
  commit: "a10974f661ad646c701c10203739aca7ee03aa3a",
  file: ".env.testnet",
  key: "NEXT_PUBLIC_BACKSTOP_V2_1",
  backstop: "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI",
} as const;
/** The BLND:USDC LP tokens the Blend team sent the pool admin for this pool's backstop: 500, seven decimals. */
const LP_FOR_BACKSTOP = 5_000_000_000n;
/** The pool's deploy, two reserves, the deposit and two status changes. The simulation puts the deploy, the dearest, under 0.1 XLM. */
const ADMIN_XLM_NEEDED = 10n * 10_000_000n;
const POOL_NAME = POOL_SETTINGS.name;
const ON_ICE = 3;
const ACTIVE = 1;
const SETUP = 6;
const WHOLE = 10_000_000n;

const go = process.argv.includes("--go");
const admin = Keypair.fromSecret(requireEnv("POOL_ADMIN_SECRET"));
const blendUtils = requireEnv("BLEND_UTILS");
const book = "veltrin-official-testnet";
const bookFile = path.join(blendUtils, `${book}.contracts.json`);
const runDir = path.join(blendUtils, "veltrin-runs");
mkdirSync(runDir, { recursive: true });
const stepLog = path.join(runDir, `${book}.steps.jsonl`);

const address = (value: string): xdr.ScVal => arg.address(value);
const read = <T>(contract: string, method: string, args: xdr.ScVal[] = []): Promise<T> => readAs<T>(admin.publicKey(), { contract, method, args });
const readBook = (): Record<string, string> => (existsSync(bookFile) ? (JSON.parse(readFileSync(bookFile, "utf8")) as { ids: Record<string, string> }).ids : {});

interface Sent {
  step: string;
  hash: string;
}
const sent: Sent[] = [];

function blendUtilsStep(label: string, args: string[]): void {
  const before = existsSync(stepLog) ? readFileSync(stepLog, "utf8").split("\n").filter(Boolean).length : 0;
  execFileSync("node", ["scripts/blend-utils-step.mjs", book, ...args], {
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      PATH: process.env.PATH,
      BLEND_UTILS: blendUtils,
      BLEND_STEP_LOG: stepLog,
      RPC_URL: STELLAR.rpcUrl,
      NETWORK_PASSPHRASE: STELLAR.passphrase,
      FRIENDBOT_URL: "unused",
      ADMIN: admin.secret(),
    },
  });
  const lines = readFileSync(stepLog, "utf8").split("\n").filter(Boolean).slice(before);
  assert(lines.length > 0, `blend-utils' ${label} sent nothing`);
  for (const line of lines) {
    const { hash, status } = JSON.parse(line) as { hash: string; status: string };
    assert(status === "PENDING", `blend-utils' ${label} sent ${hash}, which was ${status}`);
    sent.push({ step: label, hash });
  }
}

/** A contract's instance storage, read from the ledger, each key as its symbol and each value as native. */
async function instanceStorage(contract: string): Promise<Map<string, unknown>> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }),
  );
  const [entry] = (await server.getLedgerEntries(key)).entries;
  const value = entry?.val.type === "contractData" ? entry.val.contractData.val : undefined;
  assert(value?.type === "scvContractInstance", `${contract} has no instance entry`);
  return new Map((value.instance.storage ?? []).map((item) => [String(scValToNative(item.key)), scValToNative(item.val)]));
}

function stored(storage: Map<string, unknown>, key: string, contract: string): string {
  const value = storage.get(key);
  assert(typeof value === "string", `${contract} stores no ${key}`);
  return value;
}

async function xlm(account: string): Promise<bigint> {
  return BigInt((await server.getAccountEntry(account)).balance);
}

/** The pool's share of the backstop's LP in BLND and USDC, as backstop/src/backstop/pool.rs works it out. */
async function backstopHolding(comet: string, blnd: string, usdc: string, tokens: bigint): Promise<{ blnd: bigint; usdc: bigint; supply: bigint }> {
  const [supply, cometBlnd, cometUsdc] = await Promise.all([
    read<bigint>(comet, "get_total_supply"),
    read<bigint>(blnd, "balance", [address(comet)]),
    read<bigint>(usdc, "balance", [address(comet)]),
  ]);
  return { blnd: (tokens * cometBlnd) / supply, usdc: (tokens * cometUsdc) / supply, supply };
}

const poolArgs = (): xdr.ScVal[] => [
  address(admin.publicKey()),
  xdr.ScVal.scvString(POOL_NAME),
  xdr.ScVal.scvBytes(Buffer.from(POOL_SALT)),
  address(ORACLE),
  arg.u32(POOL_SETTINGS.backstopTakeRate),
  arg.u32(POOL_SETTINGS.maxPositions),
  arg.i128(POOL_SETTINGS.minCollateral),
];

async function simulateDeploy(factory: string): Promise<string> {
  const account = await server.getAccount(admin.publicKey());
  const built = new TransactionBuilder(account, { fee: "100", networkPassphrase: STELLAR.passphrase })
    .addOperation(new Contract(factory).call("deploy", ...poolArgs()))
    .setTimeout(60)
    .build();
  const simulated = await server.simulateTransaction(built);
  assert(rpc.Api.isSimulationSuccess(simulated) && simulated.result !== undefined, `the factory's deploy failed to simulate: ${rpc.Api.isSimulationError(simulated) ? simulated.error : "no result"}`);
  return String(scValToNative(simulated.result.retval));
}

const head = execFileSync("git", ["-C", blendUtils, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert(head === BLEND_UTILS_COMMIT, `BLEND_UTILS is at ${head}, not ${BLEND_UTILS_COMMIT}`);

const backstop = PUBLISHED.backstop;
assert((await contractWasm(backstop)) === BLEND_CODE.backstop.hash, `${backstop} doesn't run Blend's v2.1 backstop`);
const backstopStorage = await instanceStorage(backstop);
const factory = stored(backstopStorage, "PoolFact", backstop);
const comet = stored(backstopStorage, "BToken", backstop);
const blnd = stored(backstopStorage, "BLNDTkn", backstop);
const backstopUsdc = stored(backstopStorage, "USDCTkn", backstop);
const emitter = stored(backstopStorage, "Emitter", backstop);
assert((await read<string>(backstop, "backstop_token")) === comet, "the backstop names another LP token than it stores");
const code = {
  backstop: { address: backstop, wasm: BLEND_CODE.backstop.hash },
  factory: { address: factory, wasm: await contractWasm(factory) },
  comet: { address: comet, wasm: await contractWasm(comet) },
  emitter: { address: emitter, wasm: await contractWasm(emitter) },
};
for (const name of ["factory", "comet", "emitter"] as const) {
  assert(code[name].wasm === BLEND_CODE[name].hash, `${name} ${code[name].address} runs ${code[name].wasm}, not Blend's ${BLEND_CODE[name].hash}`);
}
const factoryStorage = await instanceStorage(factory);
const poolMeta = factoryStorage.get("PoolMeta");
assert(typeof poolMeta === "object" && poolMeta !== null, `${factory} stores no PoolMeta`);
const meta = poolMeta as { backstop?: unknown; pool_hash?: unknown; blnd_id?: unknown };
assert(meta.backstop === backstop, `the factory deploys pools against ${String(meta.backstop)}, not ${backstop}`);
assert(meta.blnd_id === blnd, "the factory names another BLND than the backstop");
const poolHash = meta.pool_hash instanceof Uint8Array ? Buffer.from(meta.pool_hash).toString("hex") : String(meta.pool_hash);
assert(poolHash === BLEND_CODE.pool.hash, `the factory deploys pool code ${poolHash}, not Blend's v2.1 pool ${BLEND_CODE.pool.hash}`);

const planned = poolAddress(factory, admin.publicKey());
const lpHeld = await read<bigint>(comet, "balance", [address(admin.publicKey())]);
const adminXlm = await xlm(admin.publicKey());
const exists = await contractExists(planned);
const stakedBefore = exists ? (await read<{ tokens: bigint }>(backstop, "pool_data", [address(planned)])).tokens : 0n;
const toDeposit = stakedBefore >= LP_FOR_BACKSTOP ? 0n : LP_FOR_BACKSTOP - stakedBefore;
const holding = await backstopHolding(comet, blnd, backstopUsdc, stakedBefore + toDeposit);
const meets = meetsThreshold({ stake: holding.blnd, pair: holding.usdc });

const missing: string[] = [];
if (adminXlm < ADMIN_XLM_NEEDED) missing.push(`the pool admin holds ${formatUnits(adminXlm, 7)} XLM, short of ${formatUnits(ADMIN_XLM_NEEDED, 7)}`);
if (lpHeld < toDeposit) missing.push(`the pool admin holds ${formatUnits(lpHeld, 7)} LP, short of the ${formatUnits(toDeposit, 7)} left to deposit`);
if (!meets) missing.push(`${formatUnits(LP_FOR_BACKSTOP, 7)} LP is worth ${holding.blnd / WHOLE} BLND and ${holding.usdc / WHOLE} USDC now, under the threshold`);

if (!go || missing.length > 0) {
  const simulatedPool = exists ? planned : await simulateDeploy(factory);
  console.log(
    JSON.stringify(
      {
        mode: go ? "stopped before sending" : "read-only; nothing sent",
        published: PUBLISHED,
        code,
        factoryDeploys: { backstop: meta.backstop, poolHash },
        pool: { planned, factoryWouldGive: simulatedPool, agree: simulatedPool === planned, alreadyDeployed: exists },
        admin: { account: admin.publicKey(), xlm: formatUnits(adminXlm, 7), lp: formatUnits(lpHeld, 7) },
        backstop: { stakedBefore: formatUnits(stakedBefore, 7), toDeposit: formatUnits(toDeposit, 7), blnd: formatUnits(holding.blnd, 7), usdc: formatUnits(holding.usdc, 7), meetsThreshold: meets },
        missing,
      },
      (_, value) => (typeof value === "bigint" ? value.toString() : value),
      2,
    ),
  );
  assert(simulatedPool === planned, "the factory would put the pool elsewhere than the salt says");
  if (missing.length > 0) throw new Error(`not sending: ${missing.join("; ")}`);
  process.exit(0);
}

const knownBook = readBook();
if (!knownBook.poolFactoryV2 || !knownBook.backstopV2) {
  writeFileSync(bookFile, `${JSON.stringify({ ids: { ...knownBook, poolFactoryV2: factory, backstopV2: backstop }, hashes: {} }, null, 2)}\n`);
}
assert(readBook().poolFactoryV2 === factory && readBook().backstopV2 === backstop, `${bookFile} names another factory or backstop`);

if (!readBook()[POOL_NAME]) {
  assert(!(await contractExists(planned)), `${planned} is on chain but not in ${bookFile}`);
  const args = { admin: admin.publicKey(), name: POOL_NAME, salt: Buffer.from(POOL_SALT).toString("hex"), oracle: ORACLE, min_collateral: `${POOL_SETTINGS.minCollateral}n`, backstop_take_rate: POOL_SETTINGS.backstopTakeRate, max_positions: POOL_SETTINGS.maxPositions };
  blendUtilsStep("setupPool", ["setup-pool", JSON.stringify(args)]);
}
const pool = readBook()[POOL_NAME]!;
assert(pool === planned, `the factory put the pool at ${pool}, not ${planned}`);
assert(await read<boolean>(factory, "is_pool", [address(pool)]), "the factory doesn't list the pool");
assert((await contractWasm(pool)) === BLEND_CODE.pool.hash, "the pool doesn't run Blend's v2.1 pool code");

for (const { asset, symbol, config } of RESERVES) {
  if ((await read<string[]>(pool, "get_reserve_list")).includes(asset)) continue;
  const status = (await read<{ status: number }>(pool, "get_config")).status;
  assert(status === SETUP, `the pool is in status ${status}, so a reserve set now waits a week`);
  blendUtilsStep(`setupReserve ${symbol}`, ["setup-reserve", JSON.stringify({ pool, asset, metadata: { ...config, supply_cap: `${config.supply_cap}n` } })]);
  // setupReserve logs and carries on when set_reserve fails, so the list is read again.
  assert((await read<string[]>(pool, "get_reserve_list")).includes(asset), `${symbol} wasn't set`);
}

const lpBefore = await read<bigint>(comet, "balance", [address(admin.publicKey())]);
const staked = (await read<{ tokens: bigint }>(backstop, "pool_data", [address(pool)])).tokens;
if (staked < LP_FOR_BACKSTOP) blendUtilsStep("fund-backstop.js", ["script", "v2/user-scripts/fund-backstop.js", "ADMIN", POOL_NAME, (LP_FOR_BACKSTOP - staked).toString()]);
const backstopData = await read<{ tokens: bigint; shares: bigint; q4w_pct: bigint; blnd: bigint; usdc: bigint }>(backstop, "pool_data", [address(pool)]);
assert(backstopData.tokens === LP_FOR_BACKSTOP, `the pool's backstop holds ${backstopData.tokens} LP, not ${LP_FOR_BACKSTOP}`);
const lpAfter = await read<bigint>(comet, "balance", [address(admin.publicKey())]);
assert(lpBefore - lpAfter === LP_FOR_BACKSTOP - staked, "the admin's LP fell by more or less than went into the backstop");

if ((await read<{ status: number }>(pool, "get_config")).status === SETUP) blendUtilsStep("set-status.js 3", ["script", "v2/user-scripts/set-status.js", "ADMIN", POOL_NAME, String(ON_ICE)]);
if ((await read<{ status: number }>(pool, "get_config")).status !== ACTIVE) blendUtilsStep("update-status.js", ["script", "v2/user-scripts/update-status.js", "ADMIN", POOL_NAME]);
const config = await read<{ status: number; oracle: string; bstop_rate: number; max_positions: number; min_collateral: bigint }>(pool, "get_config");
assert(config.status === ACTIVE, `update_status left the pool in status ${config.status}`);
assert(config.oracle === ORACLE, "the pool reads another oracle");

const reserves = await Promise.all(
  RESERVES.map(async ({ asset, symbol, config: planned }) => {
    const onChain = await read<{ config: Record<string, unknown> }>(pool, "get_reserve", [address(asset)]);
    const mismatched = Object.entries(planned).filter(([field, value]) => String(onChain.config[field]) !== String(value)).map(([field]) => field);
    assert(mismatched.length === 0, `${symbol}'s reserve differs on ${mismatched.join(", ")}`);
    return { symbol, asset, config: planned };
  }),
);
const finalHolding = await backstopHolding(comet, blnd, backstopUsdc, backstopData.tokens);

await record(
  "official-pool-v2.1",
  {
    meaning:
      "Veltrin's Blend pool on Blend's official v2.1 testnet deployment: deployed by Blend's official v2.1 pool factory and backed by Blend's official testnet backstop, with BLND:USDC LP tokens the Blend team sent the pool admin for this backstop. It lends Circle's testnet USDC and XLM, priced by Blend's oracle-aggregator over Reflector, with the reserve settings of Blend's own Testnet v2.1 pool.",
    published: PUBLISHED,
    contracts: { ...code, pool: { address: pool, wasm: BLEND_CODE.pool.hash }, blnd, backstopUsdc },
    factoryDeploys: { backstop: meta.backstop, poolHash },
    blendUtils: { commit: BLEND_UTILS_COMMIT, used: ["setupPool", "setupReserve", "fund-backstop.js", "set-status.js", "update-status.js"] },
    pool: { address: pool, admin: admin.publicKey(), salt: Buffer.from(POOL_SALT).toString("hex"), oracle: ORACLE, referencePool: REFERENCE_POOL, settings: POOL_SETTINGS, config },
    reserves,
    backstop: {
      lpFromTheBlendTeam: formatUnits(LP_FOR_BACKSTOP, 7),
      depositedThisRun: formatUnits(LP_FOR_BACKSTOP - staked, 7),
      adminLpBefore: formatUnits(lpBefore, 7),
      adminLpAfter: formatUnits(lpAfter, 7),
      poolData: backstopData,
      worth: { blnd: formatUnits(finalHolding.blnd, 7), usdc: formatUnits(finalHolding.usdc, 7), cometSupply: finalHolding.supply },
      threshold: { formula: "floor(blnd)^4 x floor(usdc) >= 10^25 in whole tokens, from backstop/src/backstop/pool.rs", threshold: THRESHOLD, product: (finalHolding.blnd / WHOLE) ** 4n * (finalHolding.usdc / WHOLE) },
    },
    activation: "set_status(3) once and then update_status to active, as Blend's own test setup does",
    transactions: sent,
  },
  "blend",
);
