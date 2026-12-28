/**
 * Veltrin's own deployment of Blend v2.1, from Blend's own code, brought up in one pass:
 *
 *   node --env-file=.env scripts/blend-v21.ts --network local          the whole run on a local quickstart network
 *   node --env-file=.env scripts/blend-v21.ts --network testnet        reads testnet and says what's missing; sends nothing
 *   node --env-file=.env scripts/blend-v21.ts --network testnet --simulate
 *       reads testnet and simulates every step that doesn't need an earlier one, with the real arguments; sends nothing
 *   node --env-file=.env scripts/blend-v21.ts --network testnet --go   sends every step that hasn't happened yet
 *
 * Blend's public testnet backstop can't be funded to the threshold from any public source, so this
 * deploys the whole stack with Veltrin's own keys, as Blend funds its own testnet deploys. Every
 * contract's code is checked against Blend's own v2.1 deployment first, and again on chain after.
 *
 * Steps blend-utils covers run through it unchanged, by `scripts/blend-utils-step.mjs`:
 *   deployBlend (emitter, factory, backstop), setupPool, setupReserve, fund-backstop.js, set-status.js,
 *   update-status.js. The rest are Veltrin's own, because blend-utils' versions name their tokens BLND and
 *   USDC or deploy the old comet: the two test tokens, the Comet v1.1 pool, handing the stake token to the
 *   emitter as blend-utils' mock-example.ts does, locking the tokens' issuer, and the owner's supply.
 *
 * Each step reads the chain first and is skipped if it already happened, so a run that stops can be run again.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Address, Asset, Contract, hash, Keypair, nativeToScVal, Operation, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { contractAddress } from "@veltrin/chains/addresses";
import { STELLAR } from "@veltrin/chains/network";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./gates/lib/evidence.ts";
import { COMET_START, COMET_WEIGHTS, ORACLE, POOL_SALT, POOL_SETTINGS, poolAddress, REFERENCE_POOL, RESERVES, STAKE_MARGIN_BPS, TEST_TOKENS, THRESHOLD } from "./gates/lib/blend-pool.ts";

/** blend-utils at the commit whose bundled wasm hashes to Blend's own v2.1 deployment. */
const BLEND_UTILS_COMMIT = "b05242df30b6b6caf9d317646f754541824a5a8b";

/**
 * Blend's own v2.1 contracts and the code they run, the same on testnet and mainnet, read on 28 Dec 2026.
 * The emitter is Blend's v1 emitter: blend-contracts-v2's emitter/README.md says v2 uses it.
 */
const BLEND_CODE = {
  factory: { hash: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9", source: "blend-contracts-v2 v2.0.0 (c19abee)", testnet: "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS", mainnet: "CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL", utils: "wasm_v2/pool_factory.wasm" },
  backstop: { hash: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2", source: "blend-contracts-v2 v2.0.0 (c19abee)", testnet: "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI", mainnet: "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ", utils: "wasm_v2/backstop.wasm" },
  pool: { hash: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e", source: "blend-contracts-v2 v2.0.0 (c19abee)", testnet: "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW", mainnet: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO", utils: "wasm_v2/pool.wasm" },
  emitter: { hash: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89", source: "blend-contracts v1.0.0 emitter (1c1daba)", testnet: "CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6", mainnet: "CCOQM6S7ICIUWA225O5PSJWUBEMXGFSSW2PQFO6FP4DQEKMS5DASRGRR", utils: "wasm_v1/emitter.wasm" },
  comet: { hash: "d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687", source: "comet-contracts-v1 v1.1.0 (b3a2d82)", testnet: "CBHZQXQFXPSQSG7DP5GKM6WQ6GOLNDKJNDY2OCPU3GDFE27OXUF6JIBV", mainnet: "CASYAKK3SHDN6S2E6IUOBVRXT3KKPVQCVQO4GNBDTVE6XZQQMW4UMIHE", utils: null },
} as const;
type Code = keyof typeof BLEND_CODE;

const COMET_WASM = "target/testnet-wasm/blend-comet-v2.1.wasm";
const MOCK_ORACLE_WASM = "target/testnet-wasm/blend-oracle.wasm";
/** Blend's own testnet comet's swap fee, 0.3%. */
const COMET_SWAP_FEE = 30_000n;
const COMET_SALT = createHash("sha256").update("veltrin blend v2.1 comet 1").digest();
const LOCAL_ORACLE_SALT = createHash("sha256").update("veltrin local mock oracle").digest();
const POOL_NAME = POOL_SETTINGS.name;
const ON_ICE = 3;
const ACTIVE = 1;
const SETUP = 6;
const SUPPLY_REQUEST = 0;
const ISSUER_XLM = "5";
/** What the owner lends the pool, Stellar units, so it has USDC for the demo's payouts on credit. */
const SUPPLY = BigInt(option("--supply") ?? "10") * 10_000_000n;
/**
 * XLM the pool admin should hold before a testnet run: 5 for the issuer's account, and fees. The
 * simulation put the dearest step, the pool's deploy, at 0.056 XLM, so 25 leaves wide room for uploads.
 */
const ADMIN_XLM_NEEDED = 25n * 10_000_000n;

const NETWORKS = {
  local: { rpcUrl: "http://localhost:8000/rpc", horizonUrl: "http://localhost:8000", passphrase: "Standalone Network ; February 2017", friendbot: "http://localhost:8000/friendbot" },
  testnet: { rpcUrl: STELLAR.rpcUrl, horizonUrl: STELLAR.horizonUrl, passphrase: STELLAR.passphrase, friendbot: "" },
} as const;

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

const networkName = option("--network") ?? "testnet";
assert(networkName === "local" || networkName === "testnet", "--network is local or testnet");
const network = NETWORKS[networkName];
const local = networkName === "local";
const go = local || process.argv.includes("--go");
const simulateOnly = process.argv.includes("--simulate");
assert(!(simulateOnly && go), "--simulate sends nothing, so it can't go with --go or --network local");
const server = new rpc.Server(network.rpcUrl, { allowHttp: local });
const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

const blendUtils = requireEnv("BLEND_UTILS");
const book = `veltrin-${networkName}`;
const bookFile = path.join(blendUtils, `${book}.contracts.json`);
const runDir = path.join(blendUtils, "veltrin-runs");
mkdirSync(runDir, { recursive: true });
const stepLog = path.join(runDir, `${book}.steps.jsonl`);

/** A local run makes fresh keys each time. A testnet run uses the ones in .env. */
const key = (name: string): Keypair => (local ? Keypair.random() : Keypair.fromSecret(requireEnv(name)));
const admin = key("POOL_ADMIN_SECRET");
const owner = key("OWNER_SECRET");
/** Until the issuer's key is made for the real run, a simulation works out the tokens from a stand-in issuer. */
const issuer = !local && !go && !process.env.TEST_TOKEN_ISSUER_SECRET ? Keypair.random() : key("TEST_TOKEN_ISSUER_SECRET");

const stakeAsset = new Asset(TEST_TOKENS.stake.code, issuer.publicKey());
const pairAsset = new Asset(TEST_TOKENS.pair.code, issuer.publicKey());
const stakeToken = stakeAsset.contractId(network.passphrase);
const pairToken = pairAsset.contractId(network.passphrase);
/** On a local network Circle's USDC doesn't exist, so a local stand-in of the same issuer takes its place. */
const localUsd = new Asset("LOCALUSD", issuer.publicKey());
const reserveAssets = RESERVES.map((reserve) =>
  local ? (reserve.symbol === "USDC" ? localUsd.contractId(network.passphrase) : Asset.native().contractId(network.passphrase)) : reserve.asset,
);

const contractId = (deployer: string, salt: Buffer): string => contractAddress(deployer, salt, network.passphrase);
const comet = contractId(admin.publicKey(), COMET_SALT);

interface Sent {
  step: string;
  by: "veltrin" | "blend-utils";
  hash: string;
}
const sent: Sent[] = [];

async function send(step: string, signer: Keypair, operation: xdr.Operation, also: Keypair[] = []): Promise<void> {
  const account = await server.getAccount(signer.publicKey());
  const built = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: network.passphrase }).addOperation(operation).setTimeout(120).build();
  // RPC simulates only contract calls, so a classic operation goes as built.
  const prepared = Operation.fromXDRObject(operation).type === "invokeHostFunction" ? await server.prepareTransaction(built) : built;
  for (const keypair of [signer, ...also]) prepared.sign(keypair);
  const response = await server.sendTransaction(prepared);
  assert(response.status === "PENDING", `${step} was not accepted: ${response.status} ${response.errorResult?.result.type ?? ""}`);
  const result = await server.pollTransaction(response.hash, { attempts: 60 });
  assert(result.status === rpc.Api.GetTransactionStatus.SUCCESS, `${step} ${response.hash} ended ${result.status}`);
  sent.push({ step, by: "veltrin", hash: response.hash });
  console.error(`${step}: ${response.hash}`);
}

async function read<T>(contract: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
  const account = await server.getAccount(admin.publicKey());
  const built = new TransactionBuilder(account, { fee: "100", networkPassphrase: network.passphrase }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(60).build();
  const simulated = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(simulated) || !simulated.result) throw new Error(`${contract}.${method} failed to simulate: ${rpc.Api.isSimulationError(simulated) ? simulated.error : "no result"}`);
  return scValToNative(simulated.result.retval) as T;
}

const tryRead = async <T>(contract: string, method: string, args: xdr.ScVal[] = []): Promise<T | undefined> => {
  try {
    return await read<T>(contract, method, args);
  } catch (error) {
    if (error instanceof Error && /failed to simulate/.test(error.message)) return undefined;
    throw error;
  }
};

async function accountEntry(account: string): Promise<{ balance: bigint } | undefined> {
  try {
    return { balance: BigInt((await server.getAccountEntry(account)).balance) };
  } catch (error) {
    if (error instanceof Error && /not found/i.test(error.message)) return undefined;
    throw error;
  }
}

/** The weight an account's own key signs with, from Horizon: 0 once it's locked. */
async function masterWeight(account: string): Promise<number> {
  const response = await fetch(`${network.horizonUrl}/accounts/${account}`);
  assert(response.ok, `Horizon has no account ${account}: ${response.status}`);
  const { signers } = (await response.json()) as { signers: { key: string; weight: number }[] };
  return signers.find(({ key }) => key === account)?.weight ?? 0;
}

async function trusts(account: string, asset: Asset): Promise<boolean> {
  const key = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(account).xdrAccountId(), asset: asset.toTrustLineXDRObject() }));
  return (await server.getLedgerEntries(key)).entries.length > 0;
}

async function contractExists(contract: string): Promise<boolean> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }),
  );
  return (await server.getLedgerEntries(key)).entries.length > 0;
}

const deployedHash = async (contract: string): Promise<string | undefined> =>
  (await contractExists(contract)) ? sha256(Buffer.from(await server.getContractWasmByContractId(contract))) : undefined;

const address = (value: string): xdr.ScVal => new Address(value).toScVal();
const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: "i128" });
const u32 = (value: number): xdr.ScVal => nativeToScVal(value, { type: "u32" });
const readBook = (): Record<string, string> => (existsSync(bookFile) ? (JSON.parse(readFileSync(bookFile, "utf8")) as { ids: Record<string, string> }).ids : {});

function blendUtilsStep(label: string, args: string[]): void {
  const before = existsSync(stepLog) ? readFileSync(stepLog, "utf8").split("\n").filter(Boolean).length : 0;
  execFileSync("node", ["scripts/blend-utils-step.mjs", book, ...args], {
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      PATH: process.env.PATH,
      BLEND_UTILS: blendUtils,
      BLEND_STEP_LOG: stepLog,
      RPC_URL: network.rpcUrl,
      NETWORK_PASSPHRASE: network.passphrase,
      FRIENDBOT_URL: network.friendbot || "unused",
      ADMIN: admin.secret(),
    },
  });
  const lines = readFileSync(stepLog, "utf8").split("\n").filter(Boolean).slice(before);
  for (const line of lines) {
    const { hash: txHash, status } = JSON.parse(line) as { hash: string; status: string };
    assert(status === "PENDING", `blend-utils' ${label} sent ${txHash}, which was ${status}`);
    sent.push({ step: label, by: "blend-utils", hash: txHash });
  }
}

/** Every contract's code before anything is sent: blend-utils' bundled wasm and the pinned comet against Blend's hashes. */
function checkCode(): Record<Code, string> {
  const head = execFileSync("git", ["-C", blendUtils, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert(head === BLEND_UTILS_COMMIT, `BLEND_UTILS is at ${head}, not ${BLEND_UTILS_COMMIT}`);
  const files = Object.fromEntries(
    Object.entries(BLEND_CODE).map(([name, code]) => {
      const file = code.utils ? path.join(blendUtils, code.utils) : COMET_WASM;
      const actual = sha256(readFileSync(file));
      assert(actual === code.hash, `${name}: ${file} hashes to ${actual}, not Blend's ${code.hash}. Stopping`);
      return [name, file];
    }),
  ) as Record<Code, string>;
  return files;
}

async function fundLocal(account: Keypair): Promise<void> {
  if (await accountEntry(account.publicKey())) return;
  const response = await fetch(`${network.friendbot}?addr=${account.publicKey()}`);
  assert(response.ok, `the local friendbot refused ${account.publicKey()}: ${response.status}`);
}

async function main(): Promise<void> {
  checkCode();
  if (local) for (const account of [admin, owner]) await fundLocal(account);

  const adminAccount = await accountEntry(admin.publicKey());
  assert(adminAccount !== undefined, `the pool admin ${admin.publicKey()} has no account on ${networkName}`);
  const missing: string[] = [];
  if (!local && adminAccount.balance < ADMIN_XLM_NEEDED) missing.push(`the pool admin holds ${adminAccount.balance} stroops of XLM, short of ${ADMIN_XLM_NEEDED}`);
  if (missing.length > 0 || !go) {
    console.log(JSON.stringify({ network: networkName, admin: admin.publicKey(), issuer: issuer.publicKey(), stakeToken, pairToken, comet, book: readBook(), missing }, null, 2));
    if (!go) return;
    throw new Error(`not sending: ${missing.join("; ")}`);
  }

  // The test tokens: issued by an account of their own, exactly what the comet starts with.
  if (!(await accountEntry(issuer.publicKey()))) await send("create the test tokens' issuer", admin, Operation.createAccount({ destination: issuer.publicKey(), startingBalance: ISSUER_XLM }));
  for (const asset of [stakeAsset, pairAsset]) {
    if (!(await trusts(admin.publicKey(), asset))) await send(`admin trusts ${asset.code}`, admin, Operation.changeTrust({ asset }));
  }
  const cometTokens = await tryRead<string[]>(comet, "get_tokens");
  if (!cometTokens) {
    for (const [asset, token, amount] of [[stakeAsset, stakeToken, COMET_START.stake], [pairAsset, pairToken, COMET_START.pair]] as const) {
      const held = (await tryRead<bigint>(token, "balance", [address(admin.publicKey())])) ?? 0n;
      if (held < amount) await send(`issue ${asset.code}`, issuer, Operation.payment({ destination: admin.publicKey(), asset, amount: formatUnits(amount - held) }));
    }
  }
  for (const asset of [stakeAsset, pairAsset, ...(local ? [localUsd, Asset.native()] : [])]) {
    if (!(await contractExists(asset.contractId(network.passphrase)))) {
      await send(`deploy the ${asset.code} asset contract`, admin, Operation.createStellarAssetContract({ asset }));
    }
  }

  // Comet v1.1, deployed straight from Blend's code and set up by its controller, the pool admin.
  if (!(await tryRead<string>(comet, "get_controller"))) {
    const wasm = readFileSync(COMET_WASM);
    if (!(await codeExists(BLEND_CODE.comet.hash))) await send("upload Comet v1.1", admin, Operation.uploadContractWasm({ wasm }));
    if (!(await contractExists(comet))) await send("deploy the comet", admin, Operation.createCustomContract({ address: new Address(admin.publicKey()), wasmHash: Buffer.from(BLEND_CODE.comet.hash, "hex"), salt: COMET_SALT }));
    await send(
      "start the comet",
      admin,
      new Contract(comet).call(
        "init",
        address(admin.publicKey()),
        xdr.ScVal.scvVec([address(stakeToken), address(pairToken)]),
        xdr.ScVal.scvVec([i128(COMET_WEIGHTS.stake), i128(COMET_WEIGHTS.pair)]),
        xdr.ScVal.scvVec([i128(COMET_START.stake), i128(COMET_START.pair)]),
        i128(COMET_SWAP_FEE),
      ),
    );
  }
  // Anyone could call `init` first on a freshly deployed comet; this is how that would show.
  assert((await read<string>(comet, "get_controller")) === admin.publicKey(), "the comet's controller isn't the pool admin");
  assert(JSON.stringify(await read<string[]>(comet, "get_tokens")) === JSON.stringify([stakeToken, pairToken]), "the comet holds other tokens");

  const oracle = local ? await localOracle() : ORACLE;

  if (!readBook().backstopV2) blendUtilsStep("deployBlend", ["deploy-blend", JSON.stringify({ stake: stakeToken, comet, pair: pairToken })]);
  const { backstopV2: backstop, poolFactoryV2: factory, emitter } = readBook();
  assert(backstop !== undefined && factory !== undefined && emitter !== undefined, "blend-utils' book is missing the backstop, factory or emitter");
  assert((await read<string>(backstop, "backstop_token")) === comet, "the backstop holds another LP token");
  assert((await read<string>(emitter, "get_backstop")) === backstop, "the emitter names another backstop");

  if (!readBook()[POOL_NAME]) {
    const args = { admin: admin.publicKey(), name: POOL_NAME, salt: Buffer.from(POOL_SALT).toString("hex"), oracle, min_collateral: `${POOL_SETTINGS.minCollateral}n`, backstop_take_rate: POOL_SETTINGS.backstopTakeRate, max_positions: POOL_SETTINGS.maxPositions };
    blendUtilsStep("setupPool", ["setup-pool", JSON.stringify(args)]);
  }
  const pool = readBook()[POOL_NAME]!;
  if (!local) assert(pool === poolAddress(factory, admin.publicKey()), `the factory put the pool at ${pool}, not where the salt says`);
  assert(await read<boolean>(factory, "is_pool", [address(pool)]), "the factory doesn't list the pool");

  for (const [at, { symbol, config }] of RESERVES.entries()) {
    const asset = reserveAssets[at]!;
    if ((await read<string[]>(pool, "get_reserve_list")).includes(asset)) continue;
    const status = (await read<{ status: number }>(pool, "get_config")).status;
    assert(status === SETUP, `the pool is in status ${status}, so a reserve set now waits a week`);
    blendUtilsStep(`setupReserve ${symbol}`, ["setup-reserve", JSON.stringify({ pool, asset, metadata: { ...config, supply_cap: `${config.supply_cap}n` } })]);
    // setupReserve logs and carries on when set_reserve fails, so the list is read again.
    assert((await read<string[]>(pool, "get_reserve_list")).includes(asset), `${symbol} wasn't set`);
  }

  const staked = (await read<{ tokens: bigint }>(backstop, "pool_data", [address(pool)])).tokens;
  const lp = await read<bigint>(comet, "balance", [address(admin.publicKey())]);
  if (lp > 0n) blendUtilsStep("fund-backstop.js", ["script", "v2/user-scripts/fund-backstop.js", "ADMIN", POOL_NAME, lp.toString()]);
  const backstopData = await read<{ tokens: bigint; shares: bigint; q4w_pct: bigint; blnd: bigint; usdc: bigint }>(backstop, "pool_data", [address(pool)]);
  assert(backstopData.tokens === staked + lp, "the backstop holds a different stake than was deposited");

  if ((await read<{ status: number }>(pool, "get_config")).status === SETUP) blendUtilsStep("set-status.js 3", ["script", "v2/user-scripts/set-status.js", "ADMIN", POOL_NAME, String(ON_ICE)]);
  if ((await read<{ status: number }>(pool, "get_config")).status !== ACTIVE) blendUtilsStep("update-status.js", ["script", "v2/user-scripts/update-status.js", "ADMIN", POOL_NAME]);
  const config = await read<{ status: number; oracle: string; bstop_rate: number; max_positions: number; min_collateral: bigint }>(pool, "get_config");
  assert(config.status === ACTIVE, `update_status left the pool in status ${config.status}`);

  // As blend-utils' mock-example.ts hands BLND to the emitter after funding, so the emitter alone can mint the stake token.
  if ((await read<string>(stakeToken, "admin")) !== emitter) await send("hand VLTSTAKE to the emitter", issuer, new Contract(stakeToken).call("set_admin", address(emitter)));
  if (local && (await tryRead<bigint>(reserveAssets[0]!, "balance", [address(owner.publicKey())])) === undefined) {
    await send("owner trusts LOCALUSD", owner, Operation.changeTrust({ asset: localUsd }));
    await send("issue LOCALUSD to the owner", issuer, Operation.payment({ destination: owner.publicKey(), asset: localUsd, amount: formatUnits(SUPPLY) }));
  }
  if ((await masterWeight(issuer.publicKey())) !== 0) await send("lock the issuer", issuer, Operation.setOptions({ masterWeight: 0 }));

  const positions = await read<{ supply: Map<number, bigint> | Record<string, bigint> }>(pool, "get_positions", [address(owner.publicKey())]);
  const supplied = positions.supply instanceof Map ? positions.supply.get(0) : positions.supply["0"];
  if (!supplied) {
    const request = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: address(reserveAssets[0]!) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: i128(SUPPLY) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: u32(SUPPLY_REQUEST) }),
    ]);
    const who = address(owner.publicKey());
    await send("owner supplies USDC", owner, new Contract(pool).call("submit", who, who, who, xdr.ScVal.scvVec([request])));
  }

  const onChain = Object.fromEntries(
    await Promise.all(
      (Object.entries({ factory, backstop, pool, emitter, comet }) as [Code, string][]).map(async ([name, contract]) => {
        const deployed = await deployedHash(contract);
        assert(deployed === BLEND_CODE[name].hash, `${name} ${contract} runs ${String(deployed)}, not Blend's ${BLEND_CODE[name].hash}`);
        return [name, { address: contract, wasm: deployed, ...BLEND_CODE[name], utils: undefined }];
      }),
    ),
  );
  const finalData = await read<{ tokens: bigint; shares: bigint; q4w_pct: bigint; blnd: bigint; usdc: bigint }>(backstop, "pool_data", [address(pool)]);
  const evidence = {
    meaning:
      "Veltrin's own deployment of Blend v2.1's contracts on testnet, with code matching Blend's own v2.1 deployment byte for byte, because Blend's public testnet backstop can't be funded to the threshold. It isn't part of Blend's official testnet deployment.",
    network: networkName,
    contracts: onChain,
    blendUtils: { commit: BLEND_UTILS_COMMIT, used: ["deployBlend", "setupPool", "setupReserve", "fund-backstop.js", "set-status.js", "update-status.js"] },
    testTokens: {
      issuer: issuer.publicKey(),
      issuerMasterWeight: await masterWeight(issuer.publicKey()),
      stake: { ...TEST_TOKENS.stake, contract: stakeToken, issued: COMET_START.stake, admin: emitter },
      pair: { ...TEST_TOKENS.pair, contract: pairToken, issued: COMET_START.pair, admin: issuer.publicKey() },
    },
    threshold: {
      formula: "floor(stake)^4 x floor(pair) >= 10^25 in whole tokens, from pool/src/pool/status.rs; with stake = 4 x pair, 256 x pair^5 >= 10^25 x (1 + margin)",
      threshold: THRESHOLD,
      marginBps: STAKE_MARGIN_BPS,
      cometStart: COMET_START,
      cometWeights: COMET_WEIGHTS,
      swapFee: COMET_SWAP_FEE,
      backstop: finalData,
    },
    pool: { address: pool, admin: admin.publicKey(), salt: Buffer.from(POOL_SALT).toString("hex"), oracle, referencePool: REFERENCE_POOL, settings: POOL_SETTINGS, config },
    reserves: RESERVES.map(({ symbol, config: reserve }, at) => ({ symbol, asset: reserveAssets[at], config: reserve })),
    supplied: { by: owner.publicKey(), asset: reserveAssets[0], amount: SUPPLY },
    transactions: sent,
  };
  const json = JSON.stringify(evidence, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2);
  if (local) {
    writeFileSync(path.join(runDir, `local-${Date.now()}.json`), json);
    console.log(json);
  } else {
    await record("pool-v2.1", evidence, "blend");
  }
}

async function codeExists(wasmHash: string): Promise<boolean> {
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") }));
  return (await server.getLedgerEntries(key)).entries.length > 0;
}

/** Blend's mock oracle on a local network, priced by hand: one dollar for the stand-in USDC, twenty cents for XLM. */
async function localOracle(): Promise<string> {
  const oracle = contractId(admin.publicKey(), LOCAL_ORACLE_SALT);
  if (await contractExists(oracle)) return oracle;
  const wasm = readFileSync(MOCK_ORACLE_WASM);
  await send("upload the mock oracle", admin, Operation.uploadContractWasm({ wasm }));
  await send("deploy the mock oracle", admin, Operation.createCustomContract({ address: new Address(admin.publicKey()), wasmHash: hash(wasm), salt: LOCAL_ORACLE_SALT }));
  const stellarAsset = (contract: string): xdr.ScVal => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), address(contract)]);
  const usd = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("USD")]);
  await send("price the mock oracle's assets", admin, new Contract(oracle).call("set_data", address(admin.publicKey()), usd, xdr.ScVal.scvVec(reserveAssets.map(stellarAsset)), u32(7), u32(300)));
  await send("set the mock oracle's prices", admin, new Contract(oracle).call("set_price_stable", xdr.ScVal.scvVec([i128(10_000_000n), i128(2_000_000n)])));
  return oracle;
}

function formatUnits(units: bigint): string {
  const whole = units / 10_000_000n;
  const fraction = (units % 10_000_000n).toString().padStart(7, "0");
  return `${whole}.${fraction}`;
}

interface Simulated {
  step: string;
  ok: boolean;
  minResourceFee?: string;
  result?: unknown;
  error?: string;
}

async function simulateStep(step: string, operation: xdr.Operation, source = admin.publicKey()): Promise<Simulated> {
  const account = await server.getAccount(source);
  const built = new TransactionBuilder(account, { fee: "100", networkPassphrase: network.passphrase }).addOperation(operation).setTimeout(60).build();
  const simulated = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationSuccess(simulated)) {
    return { step, ok: true, minResourceFee: simulated.minResourceFee, result: simulated.result ? scValToNative(simulated.result.retval) : undefined };
  }
  return { step, ok: false, error: rpc.Api.isSimulationError(simulated) ? simulated.error : "the simulation asked for a restore" };
}

/**
 * The testnet stand-in for a local run, for when a local network doesn't fit on disk. Each step that needs
 * nothing an earlier step makes is simulated with its real arguments. The rest are only read about, and say so.
 */
async function simulateTestnet(): Promise<void> {
  const files = checkCode();
  const deployedCode = await Promise.all(
    (Object.entries(BLEND_CODE) as [Code, (typeof BLEND_CODE)[Code]][])
      .filter(([name]) => name !== "pool")
      .map(async ([name, code]) => ({ name, contract: code.testnet, wasm: await deployedHash(code.testnet), expected: code.hash })),
  );
  const codeOnChain = await Promise.all(Object.entries(BLEND_CODE).map(async ([name, code]) => ({ name, hash: code.hash, uploaded: await codeExists(code.hash) })));

  const ownerUsdc = await tryRead<bigint>(STELLAR.usdc, "balance", [address(owner.publicKey())]);
  const adminAccount = await accountEntry(admin.publicKey());
  const reference = await Promise.all(
    RESERVES.map(async ({ symbol, config }) => {
      const asset = symbol === "USDC" ? "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU" : STELLAR.xlm;
      const theirs = await read<{ config: Record<string, unknown> }>(REFERENCE_POOL, "get_reserve", [address(asset)]);
      const mismatched = Object.entries(config).filter(([field, value]) => !["index", "supply_cap", "enabled"].includes(field) && String(theirs.config[field]) !== String(value));
      return { symbol, copiedFrom: asset, mismatched: mismatched.map(([field]) => field) };
    }),
  );
  const prices = await Promise.all(
    reserveAssets.map(async (asset) => ({ asset, lastprice: await tryRead<{ price: bigint; timestamp: bigint }>(ORACLE, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), address(asset)])]) })),
  );

  const factorySalt = createHash("sha256").update("veltrin blend v2.1 factory simulation").digest();
  const backstopSalt = createHash("sha256").update("veltrin blend v2.1 backstop simulation").digest();
  const emitterSalt = createHash("sha256").update("veltrin blend v2.1 emitter simulation").digest();
  const plannedFactory = contractId(admin.publicKey(), factorySalt);
  const plannedBackstop = contractId(admin.publicKey(), backstopSalt);
  const deploy = (codeName: Code, salt: Buffer, constructorArgs: xdr.ScVal[] = []): xdr.Operation =>
    Operation.createCustomContract({ address: new Address(admin.publicKey()), wasmHash: Buffer.from(BLEND_CODE[codeName].hash, "hex"), salt, constructorArgs });
  const poolInitMeta = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("backstop"), val: address(plannedBackstop) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("blnd_id"), val: address(stakeToken) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("pool_hash"), val: xdr.ScVal.scvBytes(Buffer.from(BLEND_CODE.pool.hash, "hex")) }),
  ]);
  const poolArgs = [
    address(admin.publicKey()),
    xdr.ScVal.scvString(POOL_NAME),
    xdr.ScVal.scvBytes(Buffer.from(POOL_SALT)),
    address(ORACLE),
    u32(POOL_SETTINGS.backstopTakeRate),
    u32(POOL_SETTINGS.maxPositions),
    i128(POOL_SETTINGS.minCollateral),
  ];
  const simulations = [
    await simulateStep(`deploy the ${TEST_TOKENS.stake.code} asset contract`, Operation.createStellarAssetContract({ asset: stakeAsset })),
    await simulateStep(`deploy the ${TEST_TOKENS.pair.code} asset contract`, Operation.createStellarAssetContract({ asset: pairAsset })),
    await simulateStep("deploy the comet", deploy("comet", COMET_SALT)),
    await simulateStep("deploy the emitter (blend-utils deployBlend)", deploy("emitter", emitterSalt)),
    await simulateStep("deploy the factory with its constructor (blend-utils deployBlend)", deploy("factory", factorySalt, [poolInitMeta])),
    await simulateStep(
      "deploy the backstop with its constructor (blend-utils deployBlend)",
      deploy("backstop", backstopSalt, [address(comet), address(contractId(admin.publicKey(), emitterSalt)), address(stakeToken), address(pairToken), address(plannedFactory), xdr.ScVal.scvVec([])]),
    ),
    // The same factory code as Veltrin's own, so its answer is the address formula and the argument check Veltrin's factory will give.
    await simulateStep("deploy the pool through a v2.1 factory (blend-utils setupPool)", new Contract(BLEND_CODE.factory.testnet).call("deploy", ...poolArgs)),
  ];
  const poolFromBlendFactory = simulations.at(-1)?.result;

  const report = {
    mode: "testnet, read-only and simulated; nothing sent",
    code: { files, deployedByBlend: deployedCode, uploadedOnTestnet: codeOnChain },
    accounts: { admin: admin.publicKey(), adminXlmStroops: adminAccount?.balance, adminXlmNeeded: ADMIN_XLM_NEEDED, owner: owner.publicKey(), ownerCircleUsdc: ownerUsdc, supply: SUPPLY },
    issuer: process.env.TEST_TOKEN_ISSUER_SECRET ? issuer.publicKey() : `${issuer.publicKey()} (a stand-in: the real issuer's key is made at the real run)`,
    poolAddressFormula: { worksOutTo: poolAddress(BLEND_CODE.factory.testnet, admin.publicKey()), factoryGives: poolFromBlendFactory, agree: poolFromBlendFactory === poolAddress(BLEND_CODE.factory.testnet, admin.publicKey()) },
    reservesAgainstBlendsTestnetPool: reference,
    oracle: prices,
    simulations,
    notSimulated: [
      "issuing and trusting the test tokens, creating and locking their issuer: classic operations, which RPC can't simulate",
      "the comet's init, the reserves, the backstop deposit, set_status(3), update_status, handing VLTSTAKE to the emitter and the owner's supply: each needs a contract an earlier step makes. contracts/stellar/vault/src/test_blend_v21.rs runs them on Blend's pinned code",
    ],
  };
  console.log(JSON.stringify(report, (_, value) => (typeof value === "bigint" ? value.toString() : value), 2));
  assert(deployedCode.every(({ wasm, expected }) => wasm === expected), "a Blend contract on testnet runs other code than the table says");
  assert(simulations.every(({ ok }) => ok), "a step failed to simulate");
  assert(report.poolAddressFormula.agree, "the factory would put the pool elsewhere than the formula says");
  assert(reference.every(({ mismatched }) => mismatched.length === 0), "a reserve differs from Blend's own testnet pool");
}

if (simulateOnly) await simulateTestnet();
else await main();
