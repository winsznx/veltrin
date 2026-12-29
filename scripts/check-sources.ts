/**
 * Reads every official address on chain and fails if any of them is not what its source says, or
 * if the README's "Official sources" table has drifted from the list in packages/chains/src/sources.ts.
 * Needs no keys: reads go through any funded testnet account, READ_ACCOUNT if set.
 *
 *   pnpm check:sources
 */
import { readFile } from "node:fs/promises";
import { Asset, scValToNative, xdr } from "@stellar/stellar-sdk";
import { getAddress, isAddressEqual, parseAbi } from "viem";
import { evmClient } from "@veltrin/chains/evm";
import { BLEND_POOL, IRIS_URL, SOROSWAP, STELLAR } from "@veltrin/chains/network";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { BLEND_FACTORY, BLEND_POOL_DEPLOY, BLEND_V21_BACKSTOP, BLEND_V21_FACTORY, BLEND_V2_POOL, OFFICIAL_SOURCES, REDSTONE, REFLECTOR, type OfficialSource } from "@veltrin/chains/sources";
import { arg, contractStorage, contractWasm, read, server } from "@veltrin/chains/stellar";
import { BLEND_CODE } from "./gates/lib/blend-pool.ts";

/** The owner account of the demo vault, public and funded. Any funded account works. */
const DEFAULT_READER = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";
const HORIZON = "https://horizon-testnet.stellar.org";
const REFLECTOR_DECIMALS = 14;
const USDC_DECIMALS = 6;
const reader = process.env.READ_ACCOUNT || DEFAULT_READER;

const stellarRead = <T>(contract: string, method: string, args: xdr.ScVal[] = []) => read<T>(reader, { contract, method, args });
const evmAbi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function localMessageTransmitter() view returns (address)",
  "function localDomain() view returns (uint32)",
]);

async function horizon<T>(path: string): Promise<T> {
  const response = await fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Horizon answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

function expect(actual: unknown, expected: unknown, what: string): string {
  if (actual !== expected) throw new Error(`${what} is ${String(actual)}, expected ${String(expected)}`);
  return `${what} is ${String(actual)}`;
}

const stellarChecks: Record<string, () => Promise<string>> = {
  [STELLAR.usdcIssuer]: async () => {
    await server.getAccountEntry(STELLAR.usdcIssuer);
    return expect(new Asset("USDC", STELLAR.usdcIssuer).contractId(STELLAR.passphrase), STELLAR.usdc, "its USDC asset contract");
  },
  [STELLAR.usdc]: async () => {
    expect(new Asset("USDC", STELLAR.usdcIssuer).contractId(STELLAR.passphrase), STELLAR.usdc, "the derived id");
    return expect(await stellarRead<string>(STELLAR.usdc, "name"), `USDC:${STELLAR.usdcIssuer}`, "name()");
  },
  [STELLAR.xlm]: async () => {
    expect(Asset.native().contractId(STELLAR.passphrase), STELLAR.xlm, "the derived id");
    return expect(await stellarRead<string>(STELLAR.xlm, "name"), "native", "name()");
  },
  [STELLAR.messenger]: async () => `runs wasm ${(await contractWasm(STELLAR.messenger)).slice(0, 12)}`,
  [STELLAR.transmitter]: async () => `runs wasm ${(await contractWasm(STELLAR.transmitter)).slice(0, 12)}`,
  [STELLAR.forwarder]: async () => `runs wasm ${(await contractWasm(STELLAR.forwarder)).slice(0, 12)}`,
  [IRIS_URL]: async () => {
    const response = await fetch(`${IRIS_URL}/v2/burn/USDC/fees/${STELLAR.domain}/${EVM_CHAINS["base-sepolia"].domain}`, { signal: AbortSignal.timeout(15_000) });
    return expect(response.status, 200, "the fee endpoint's status");
  },
  [BLEND_V21_BACKSTOP]: async () => {
    expect(await contractWasm(BLEND_V21_BACKSTOP), BLEND_CODE.backstop.hash, "its wasm");
    expect(await stellarRead<string>(BLEND_V21_BACKSTOP, "backstop_token"), BLEND_CODE.comet.testnet, "backstop_token()");
    const { tokens } = await stellarRead<{ tokens: bigint }>(BLEND_V21_BACKSTOP, "pool_data", [arg.address(BLEND_POOL)]);
    return `runs Blend's v2.1 backstop and holds ${tokens} LP units for the pool new vaults use`;
  },
  [BLEND_V21_FACTORY]: async () => {
    expect((await contractStorage(BLEND_V21_BACKSTOP)).get("PoolFact"), BLEND_V21_FACTORY, "the backstop's PoolFact");
    expect(await contractWasm(BLEND_V21_FACTORY), BLEND_CODE.factory.hash, "its wasm");
    expect(await stellarRead<boolean>(BLEND_V21_FACTORY, "is_pool", [arg.address(STELLAR.xlm)]), false, "is_pool(XLM)");
    return expect(await stellarRead<boolean>(BLEND_V21_FACTORY, "is_pool", [arg.address(BLEND_POOL)]), true, "is_pool(the pool new vaults use)");
  },
  [BLEND_FACTORY]: async () => {
    expect(await stellarRead<boolean>(BLEND_FACTORY, "is_pool", [arg.address(STELLAR.xlm)]), false, "is_pool(XLM)");
    return expect(await stellarRead<boolean>(BLEND_FACTORY, "is_pool", [arg.address(BLEND_V2_POOL)]), true, "is_pool(pool)");
  },
  [BLEND_V2_POOL]: async () => {
    const transaction = await horizon<{ successful: boolean }>(`/transactions/${BLEND_POOL_DEPLOY}`);
    expect(transaction.successful, true, "the deploy transaction's success");
    const { _embedded } = await horizon<{ _embedded: { records: { parameters: { value: string }[] }[] } }>(`/transactions/${BLEND_POOL_DEPLOY}/operations`);
    const [contract, method] = _embedded.records[0]!.parameters.map(({ value }) => scValToNative(xdr.ScVal.fromXDR(value, "base64")));
    expect(contract, BLEND_FACTORY, "the contract the deploy transaction calls");
    expect(method, "deploy", "the function it calls");
    const config = await stellarRead<{ oracle: string }>(BLEND_V2_POOL, "get_config");
    return `deployed by ${BLEND_POOL_DEPLOY.slice(0, 12)} through the factory, priced by oracle ${config.oracle}`;
  },
  [REFLECTOR]: async () => {
    expect(await stellarRead<number>(REFLECTOR, "decimals"), REFLECTOR_DECIMALS, "decimals()");
    const quote = await stellarRead<{ price: bigint } | undefined>(REFLECTOR, "lastprice", [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("XLM")]),
    ]);
    if (!quote) throw new Error("Reflector has no XLM price");
    return "decimals() is 14 and it prices XLM";
  },
  [REDSTONE]: async () => {
    const data = await stellarRead<unknown[]>(REDSTONE, "read_price_data", [xdr.ScVal.scvVec([xdr.ScVal.scvString("XLM")])]);
    if (data.length !== 1) throw new Error("RedStone returned no XLM price");
    return "read_price_data([XLM]) returns a price";
  },
  [SOROSWAP.router]: async () => expect(await stellarRead<string>(SOROSWAP.router, "get_factory"), SOROSWAP.factory, "get_factory()"),
  [SOROSWAP.factory]: async () =>
    expect(await stellarRead<string>(SOROSWAP.factory, "get_pair", [arg.address(STELLAR.xlm), arg.address(STELLAR.usdc)]), SOROSWAP.xlmUsdcPair, "get_pair(XLM, USDC)"),
};

async function evmCheck(source: OfficialSource): Promise<string> {
  const chain = Object.values(EVM_CHAINS).find(({ name }) => name === source.network)!;
  const client = evmClient(chain);
  const address = getAddress(source.address);
  if (isAddressEqual(address, chain.usdc)) {
    expect(await client.readContract({ address, abi: evmAbi, functionName: "decimals" }), USDC_DECIMALS, "decimals()");
    return expect(await client.readContract({ address, abi: evmAbi, functionName: "symbol" }), "USDC", "symbol()");
  }
  if (isAddressEqual(address, chain.messenger)) {
    const transmitter = await client.readContract({ address, abi: evmAbi, functionName: "localMessageTransmitter" });
    return expect(getAddress(transmitter), getAddress(chain.transmitter), "localMessageTransmitter()");
  }
  return expect(await client.readContract({ address, abi: evmAbi, functionName: "localDomain" }), chain.domain, "localDomain()");
}

async function readmeDrift(): Promise<string[]> {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.split(/^## Official sources$/m)[1]?.split(/^## /m)[0];
  if (!section) return ["the README has no \"## Official sources\" section"];
  return OFFICIAL_SOURCES.flatMap(({ what, network, address, url }) => [
    ...(section.includes(address) ? [] : [`${what} on ${network}: ${address} is missing from the README table`]),
    ...(section.includes(url) ? [] : [`${what} on ${network}: ${url} is missing from the README table`]),
  ]);
}

const results = await Promise.all(
  OFFICIAL_SOURCES.map(async (source) => {
    const check = stellarChecks[source.address] ?? (() => evmCheck(source));
    try {
      return { source, ok: true, detail: await check() };
    } catch (error) {
      return { source, ok: false, detail: (error as Error).message };
    }
  }),
);
for (const { source, ok, detail } of results) {
  console.log(`${ok ? "ok  " : "FAIL"} ${source.network.padEnd(17)} ${source.what.padEnd(34)} ${source.address}  ${detail}`);
}
const drift = await readmeDrift();
for (const problem of drift) console.log(`FAIL README  ${problem}`);
const failed = results.filter(({ ok }) => !ok).length + drift.length;
console.log(failed === 0 ? `\nall ${results.length} sources match on chain and in the README` : `\n${failed} problems`);
process.exitCode = failed === 0 ? 0 : 1;
