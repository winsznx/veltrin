/**
 * Deploys the oracle Veltrin's Blend v2.1 pool will read and proves it before any pool depends on it.
 *
 * The oracle is Blend's oracle-aggregator v2.0.0, deployed from the wasm Blend released on GitHub,
 * over Reflector's external USD feed. The aggregator maps each asset address the pool asks about to
 * the symbol Reflector prices it under, and passes Reflector's price and round time through. Once both
 * assets are added the admin goes to the aggregator's own address, which can never sign, so no one can
 * add, change or re-point an asset afterwards. A pool's oracle is fixed for good, so the gate then reads
 * both prices through the aggregator, matches them to Reflector's own answer, and runs Veltrin's price
 * check against them before recording. A run that stops part way can be run again: it picks up from
 * whatever the chain already holds.
 *
 *   pnpm gate scripts/gates/blend-oracle.ts
 */
import { createHash } from "node:crypto";
import { Address, BASE_FEE, Keypair, nativeToScVal, Operation, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { checkPrices } from "@veltrin/domain/prices";
import { contractAddress } from "@veltrin/chains/addresses";
import { stellarAsset } from "@veltrin/chains/blend";
import { readPrices } from "@veltrin/chains/feeds";
import { ORACLE_AGGREGATOR, STELLAR } from "@veltrin/chains/network";
import { arg, contractExists, contractWasm, invoke, read, server, submit, summarize, type Receipt } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";
import { routeThrough, steadyRelay, type NetworkEvent } from "./lib/steady.ts";
import { RUN } from "./lib/vault.ts";

/** oracle-aggregator_v2.0.0.wasm from Blend's release v2.0.0_oracle-aggregator_cli22.0.1, built from b97e0a8. */
const AGGREGATOR_WASM = "41df04894bf2d8291492326f7a6ab9c90a90cc9828e31990ce8aeeab42680bfd";
const AGGREGATOR_SOURCE = "https://github.com/blend-capital/oracle-aggregator/tree/b97e0a83283e585ca92016c9388320f210268cf1";
const AGGREGATOR_RELEASE = "https://github.com/blend-capital/oracle-aggregator/releases/tag/v2.0.0_oracle-aggregator_cli22.0.1";
/** Reflector's testnet feed of external prices, quoted in USD with fourteen decimals every 300 seconds. */
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REFLECTOR_DECIMALS = 14;
/** The decimals the aggregator reports in, as Blend's own pools use. */
const DECIMALS = 7;
/** Three of Reflector's rounds. An older price comes back as none, and the pool refuses to price with none. */
const MAX_AGE_SECONDS = 900;
/**
 * The widest move allowed between two of Reflector's consecutive rounds, in whole percent, before the
 * aggregator gives no price. A single round off by more than this is treated as broken, not as news.
 */
const ASSETS = [
  { asset: STELLAR.xlm, symbol: "XLM", maxDevPercent: 10 },
  { asset: STELLAR.usdc, symbol: "USDC", maxDevPercent: 5 },
] as const;

const FALLBACK_RPC = "https://rpc.ankr.com/stellar_testnet_soroban";
const network: NetworkEvent[] = [];
routeThrough(
  server,
  steadyRelay({
    primary: STELLAR.rpcUrl,
    fallback: FALLBACK_RPC,
    passphrase: STELLAR.passphrase,
    log: (event) => {
      network.push({ at: new Date().toISOString(), ...event });
      console.error(`network ${event.kind}, ${event.call}: ${event.detail}`);
    },
  }),
);

const deployer = Keypair.fromSecret(requireEnv("POOL_ADMIN_SECRET"));
const salt = createHash("sha256").update("veltrin blend v2.1 oracle").digest();
const other = (symbol: string): xdr.ScVal => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);

const deployOperation = Operation.createCustomContract({
  address: new Address(deployer.publicKey()),
  wasmHash: Buffer.from(AGGREGATOR_WASM, "hex"),
  salt,
  constructorArgs: [arg.address(deployer.publicKey()), other("USD"), arg.u32(DECIMALS), nativeToScVal(BigInt(MAX_AGE_SECONDS), { type: "u64" })],
});

async function send(operation: xdr.Operation): Promise<Receipt> {
  const account = await server.getAccount(deployer.publicKey());
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase }).addOperation(operation).setTimeout(60).build();
  const prepared = await server.prepareTransaction(built);
  prepared.sign(deployer);
  const receipt = await submit(prepared);
  assert(receipt.status === "SUCCESS", `${receipt.hash} ended ${receipt.status}`);
  return receipt;
}

/** The admin the aggregator keeps in its instance storage, read from the ledger rather than through a call. */
async function storedAdmin(contract: string): Promise<string> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const [entry] = (await server.getLedgerEntries(key)).entries;
  const value = entry?.val.type === "contractData" ? entry.val.contractData.val : undefined;
  assert(value?.type === "scvContractInstance", `${contract} has no instance entry`);
  const admin = (value.instance.storage ?? []).find(({ key: name }) => scValToNative(name) === "Admin");
  assert(admin !== undefined, `${contract} stores no admin`);
  return String(scValToNative(admin.val));
}

/** Every contract call the set-up key has made, from Horizon, so a run that resumed still lists the set-up. */
async function setUpHistory(account: string): Promise<{ hash: string; function: string; at: string }[]> {
  const response = await fetch(`${STELLAR.horizonUrl}/accounts/${account}/operations?limit=200&order=asc`, { signal: AbortSignal.timeout(30_000) });
  assert(response.ok, `Horizon answered ${response.status} for ${account}'s operations`);
  const body = (await response.json()) as { _embedded: { records: { type: string; transaction_hash: string; function?: string; created_at: string; transaction_successful: boolean }[] } };
  return body._embedded.records
    .filter(({ type, transaction_successful }) => type === "invoke_host_function" && transaction_successful)
    .map((operation) => ({ hash: operation.transaction_hash, function: operation.function ?? "", at: operation.created_at }));
}

async function confirmed(call: Parameters<typeof invoke>[1]): Promise<Receipt> {
  const receipt = await invoke(deployer, call);
  assert(receipt.status === "SUCCESS", `${call.method} ended ${receipt.status} in ${receipt.hash}`);
  return receipt;
}

const aggregator = contractAddress(deployer.publicKey(), salt);
const deployed = (await contractExists(aggregator)) ? "already deployed" : summarize(await send(deployOperation));
assert(await contractExists(aggregator), `${aggregator} isn't on chain after deploying it`);
assert((await contractWasm(aggregator)) === AGGREGATOR_WASM, `${aggregator} doesn't run Blend's aggregator release`);

const aggregatorRead = <T>(method: string) => read<T>(deployer.publicKey(), { contract: aggregator, method });
const oracles = await aggregatorRead<{ address: string }[]>("oracles");
const addOracle = oracles.some(({ address }) => address === REFLECTOR)
  ? "already added"
  : summarize(await confirmed({ contract: aggregator, method: "add_oracle", args: [arg.address(REFLECTOR)] }));
const configured = await aggregatorRead<Map<unknown, unknown> | Record<string, unknown>>("asset_configs");
const configuredCount = configured instanceof Map ? configured.size : Object.keys(configured).length;
const added = [];
for (const [index, { asset, symbol, maxDevPercent }] of ASSETS.entries()) {
  if (index < configuredCount) {
    added.push({ asset, reflectorSymbol: symbol, maxDevPercent, add: "already added" });
    continue;
  }
  const receipt = await confirmed({
    contract: aggregator,
    method: "add_asset",
    args: [stellarAsset(asset), arg.address(REFLECTOR), other(symbol), arg.u32(maxDevPercent)],
  });
  added.push({ asset, reflectorSymbol: symbol, maxDevPercent, add: summarize(receipt) });
}

const handOver = { contract: aggregator, method: "set_admin", args: [arg.address(aggregator)] };
const renounce = (await storedAdmin(aggregator)) === aggregator ? "already handed over" : summarize(await confirmed(handOver));
const admin = await storedAdmin(aggregator);
assert(admin === aggregator, `the aggregator's admin is ${admin}, not its own address`);

type Quote = { price: bigint; timestamp: bigint } | undefined;
const reads = [];
const prices: Record<string, { asset: string; price: bigint; timestamp: number } | null> = {};
for (const { asset, symbol } of ASSETS) {
  const through = await read<Quote>(deployer.publicKey(), { contract: aggregator, method: "lastprice", args: [stellarAsset(asset)] });
  const direct = await read<Quote>(deployer.publicKey(), { contract: REFLECTOR, method: "lastprice", args: [other(symbol)] });
  assert(through !== undefined, `the aggregator gave no price for ${symbol}`);
  assert(direct !== undefined, `Reflector gave no price for ${symbol}`);
  const scaled = direct.price / 10n ** BigInt(REFLECTOR_DECIMALS - DECIMALS);
  if (through.timestamp === direct.timestamp) {
    assert(through.price === scaled, `the aggregator's ${symbol} price ${through.price} isn't Reflector's ${scaled} for the same round`);
  }
  prices[asset] = { asset, price: through.price, timestamp: Number(through.timestamp) };
  reads.push({ symbol, asset, aggregator: through, reflector: { ...direct, inAggregatorDecimals: scaled }, sameRound: through.timestamp === direct.timestamp });
}

const now = Math.floor(Date.now() / 1000);
// Checked as the pool reading this oracle will be: Reflector is its own price there, so RedStone alone is compared.
const check = checkPrices(await readPrices(deployer.publicKey(), { prices, pool: { priceDecimals: DECIMALS } }, ASSETS.map(({ asset }) => asset), ORACLE_AGGREGATOR), now);
assert(check.ok, `Veltrin's price check refuses the aggregator: ${check.blockers.join("; ")}`);

await record(
  `oracle-aggregator-${RUN}`,
  {
    meaning:
      "Blend's oracle-aggregator, deployed from Blend's own release over Reflector's external USD feed, prices Circle USDC and XLM by asset address with Reflector's figures, and Veltrin's price check passes against it. Its admin is its own address, so no key can change it. Veltrin's Blend v2.1 pool is to read this oracle.",
    oracle: {
      address: aggregator,
      wasm: AGGREGATOR_WASM,
      release: AGGREGATOR_RELEASE,
      source: AGGREGATOR_SOURCE,
      audit: "Blend's README says the oracle aggregator has not been audited.",
      base: "Other(USD)",
      decimals: DECIMALS,
      maxAgeSeconds: MAX_AGE_SECONDS,
      deploy: { by: deployer.publicKey(), salt: salt.toString("hex"), transaction: deployed },
    },
    source: { reflector: REFLECTOR, base: "Other(USD)", decimals: REFLECTOR_DECIMALS, addOracle },
    assets: added,
    admin: {
      stored: admin,
      setAdmin: renounce,
      meaning: "The aggregator's own address is its admin. A contract can't sign for itself from outside, so no key can add, change or re-point an asset.",
    },
    setUpHistory: await setUpHistory(deployer.publicKey()),
    reads,
    priceCheck: check,
    network: { primary: STELLAR.rpcUrl, fallback: FALLBACK_RPC, events: network },
    unit: "prices in the aggregator's seven decimals unless marked, timestamps in Unix seconds",
  },
  "blend",
);
