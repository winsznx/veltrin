/**
 * Reads every official address where it lives and fails if any of them is not what its source says, if the
 * code behind Circle's Stellar contracts or the signature verifiers has changed, or if the README or
 * the docs' Official sources page leaves out anything in packages/chains/src/sources.ts.
 * Needs no keys: reads go through any funded testnet account, READ_ACCOUNT if set.
 *
 *   pnpm check:sources
 */
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { Asset, scValToNative, xdr } from "@stellar/stellar-sdk";
import { getAddress, isAddressEqual, parseAbi } from "viem";
import { entryPoint08Address, toSimple7702SmartAccount } from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { evmClient, viemChain } from "@veltrin/chains/evm";
import { pimlicoBundler } from "@veltrin/chains/gasless";
import { BLEND_POOL, CIRCLE_PAYMASTER, ED25519_VERIFIER, IRIS_URL, PIMLICO_URL, SMART_ACCOUNT_WASM, SOROSWAP, STELLAR, WEBAUTHN_VERIFIER } from "@veltrin/chains/network";
import { EVM_CHAINS, type EvmChain } from "@veltrin/chains/registry";
import { BLEND_FACTORY, BLEND_POOL_DEPLOY, BLEND_V21_BACKSTOP, BLEND_V21_FACTORY, BLEND_V2_POOL, ENTRY_POINT, MULTICALL3, OFFICIAL_SOURCES, REDSTONE, REFLECTOR, SIMPLE_7702_ACCOUNT, WALLET_ICON_HOSTS, type OfficialSource } from "@veltrin/chains/sources";
import { arg, contractStorage, contractWasm, read, server } from "@veltrin/chains/stellar";
import { BLEND_CODE } from "./gates/lib/blend-pool.ts";

/** The owner account of the demo vault, public and funded. Any funded account works. */
const DEFAULT_READER = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";
const HORIZON = "https://horizon-testnet.stellar.org";
const REFLECTOR_DECIMALS = 14;
const USDC_DECIMALS = 6;
/**
 * The code each contract ran when it was last reviewed, so a change of code fails the check. Circle's were read on
 * 30 Dec 2026, since Circle publishes no hashes. The verifiers' are the ones smart-account-kit's deployment manifest lists.
 */
const CODE: Record<string, string> = {
  [STELLAR.messenger]: "a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe",
  [STELLAR.transmitter]: "8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614",
  [STELLAR.forwarder]: "caa4d100b5d102c07db3ff08d4c53f1f89562e8bbbf45e8bab593b1d99c1dec5",
  [WEBAUTHN_VERIFIER]: "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76",
  [ED25519_VERIFIER]: "60e8798db610bdaf3370d39ebda56ee1dc2c15ce1c3a9e28b528bfa24a06b477",
};
const reader = process.env.READ_ACCOUNT || DEFAULT_READER;

const stellarRead = <T>(contract: string, method: string, args: xdr.ScVal[] = []) => read<T>(reader, { contract, method, args });
const evmAbi = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function localMessageTransmitter() view returns (address)",
  "function localDomain() view returns (uint32)",
  "function entryPoint() view returns (address)",
  "function token() view returns (address)",
  "function getChainId() view returns (uint256)",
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

const runsPinnedCode = async (contract: string): Promise<string> => expect(await contractWasm(contract), CODE[contract], "its wasm");

/** Runs one check on every EVM chain in the registry, and says how many it held on. */
async function onEveryChain(what: string, check: (chain: EvmChain) => Promise<unknown>): Promise<string> {
  const chains = Object.values(EVM_CHAINS);
  for (const chain of chains) {
    try {
      await check(chain);
    } catch (error) {
      throw new Error(`on ${chain.name}, ${(error as Error).message}`);
    }
  }
  return `${what} on all ${chains.length} chains`;
}

/** Every icon the installed Stellar Wallets Kit loads from an outside host. */
async function kitIcons(): Promise<URL[]> {
  const kit = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const modules = dirname(kit.resolve("@creit.tech/stellar-wallets-kit/modules/utils"));
  const listed = await readFile(`${modules}/utils.js`, "utf8");
  const files = (await readdir(modules)).filter((file) => file.endsWith(".module.js") && listed.includes(`./${file}`));
  const sources = await Promise.all(files.map((file) => readFile(`${modules}/${file}`, "utf8")));
  return sources.flatMap((source) => [...source.matchAll(/"(https:\/\/[^"]+\.(?:png|svg|jpg|webp))"/g)].map((match) => new URL(match[1]!)));
}

const icons = kitIcons();

async function iconHost(host: string): Promise<string> {
  const known: readonly string[] = WALLET_ICON_HOSTS.map((entry) => entry.host);
  const unlisted = (await icons).find(({ origin }) => !known.includes(origin));
  if (unlisted) throw new Error(`the wallet kit also loads icons from ${unlisted.origin}, which isn't listed`);
  const [icon] = (await icons).filter(({ origin }) => origin === host);
  if (!icon) throw new Error("the wallet kit loads no icon from it");
  const response = await fetch(icon, { method: "HEAD", signal: AbortSignal.timeout(15_000) });
  return expect(response.status, 200, `the status of ${icon.pathname}`);
}

const checks: Record<string, () => Promise<string>> = {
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
  [STELLAR.messenger]: () => runsPinnedCode(STELLAR.messenger),
  [STELLAR.transmitter]: () => runsPinnedCode(STELLAR.transmitter),
  [STELLAR.forwarder]: () => runsPinnedCode(STELLAR.forwarder),
  [WEBAUTHN_VERIFIER]: () => runsPinnedCode(WEBAUTHN_VERIFIER),
  [ED25519_VERIFIER]: () => runsPinnedCode(ED25519_VERIFIER),
  [SMART_ACCOUNT_WASM]: async () => {
    const code = await server.getContractWasmByHash(SMART_ACCOUNT_WASM, "hex");
    return expect(createHash("sha256").update(code).digest("hex"), SMART_ACCOUNT_WASM, "the uploaded code's hash");
  },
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
  [CIRCLE_PAYMASTER]: () =>
    onEveryChain("entryPoint() is EntryPoint v0.8 and token() is Circle's USDC", async (chain) => {
      const paymaster = { address: CIRCLE_PAYMASTER, abi: evmAbi } as const;
      expect(getAddress(await evmClient(chain).readContract({ ...paymaster, functionName: "entryPoint" })), getAddress(ENTRY_POINT), "entryPoint()");
      expect(getAddress(await evmClient(chain).readContract({ ...paymaster, functionName: "token" })), getAddress(chain.usdc), "token()");
    }),
  [ENTRY_POINT]: () => {
    expect(entryPoint08Address, ENTRY_POINT, "viem's EntryPoint v0.8");
    return onEveryChain("it has code and is the EntryPoint v0.8 viem uses", async (chain) => {
      if (!(await evmClient(chain).getCode({ address: ENTRY_POINT }))) throw new Error("the address has no code");
    });
  },
  [SIMPLE_7702_ACCOUNT]: () =>
    onEveryChain("it's the account code viem delegates to, for EntryPoint v0.8", async (chain) => {
      const { authorization } = await toSimple7702SmartAccount({ client: evmClient(chain), owner: privateKeyToAccount(generatePrivateKey()) });
      expect(authorization?.address, SIMPLE_7702_ACCOUNT, "viem's account code");
      expect(getAddress(await evmClient(chain).readContract({ address: SIMPLE_7702_ACCOUNT, abi: evmAbi, functionName: "entryPoint" })), getAddress(ENTRY_POINT), "entryPoint()");
    }),
  [MULTICALL3]: () =>
    onEveryChain("it's viem's Multicall3 and getChainId() is the chain's", async (chain) => {
      expect(viemChain(chain).contracts?.multicall3?.address.toLowerCase(), MULTICALL3.toLowerCase(), "viem's Multicall3");
      expect(Number(await evmClient(chain).readContract({ address: MULTICALL3, abi: evmAbi, functionName: "getChainId" })), chain.chainId, "getChainId()");
    }),
  [PIMLICO_URL]: () =>
    onEveryChain("it supports EntryPoint v0.8", async (chain) => {
      const response = await fetch(pimlicoBundler(chain), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_supportedEntryPoints", params: [] }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`the bundler answered ${response.status}`);
      if (!(await response.text()).toLowerCase().includes(ENTRY_POINT.toLowerCase())) throw new Error("the bundler doesn't list EntryPoint v0.8");
    }),
  ...Object.fromEntries(WALLET_ICON_HOSTS.map(({ host }) => [host, () => iconHost(host)])),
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

const DOCS_PAGE = "packages/docs/content/official-sources.md";

/** What the README's table and the docs' page leave out of the list in packages/chains/src/sources.ts. */
async function drift(): Promise<string[]> {
  const readme = (await readFile(new URL("../README.md", import.meta.url), "utf8")).split(/^## Official sources$/m)[1]?.split(/^## /m)[0];
  if (!readme) return ["the README has no \"## Official sources\" section"];
  const docs = await readFile(new URL(`../${DOCS_PAGE}`, import.meta.url), "utf8");
  return OFFICIAL_SOURCES.flatMap(({ what, network, address, url }) =>
    [address, url].flatMap((value) => [
      ...(readme.includes(value) ? [] : [`${what} on ${network}: ${value} is missing from the README table`]),
      ...(docs.includes(value) ? [] : [`${what} on ${network}: ${value} is missing from ${DOCS_PAGE}`]),
    ]),
  );
}

const results = await Promise.all(
  OFFICIAL_SOURCES.map(async (source) => {
    const check = checks[source.address] ?? (() => evmCheck(source));
    try {
      return { source, ok: true, detail: await check() };
    } catch (error) {
      return { source, ok: false, detail: (error as Error).message };
    }
  }),
);
for (const { source, ok, detail } of results) {
  console.log(`${ok ? "ok  " : "FAIL"} ${source.network.padEnd(21)} ${source.what.padEnd(45)} ${source.address}  ${detail}`);
}
const missing = await drift();
for (const problem of missing) console.log(`FAIL list  ${problem}`);
const failed = results.filter(({ ok }) => !ok).length + missing.length;
console.log(failed === 0 ? `\nall ${results.length} sources match, and the README and the docs list each one` : `\n${failed} problems`);
process.exitCode = failed === 0 ? 0 : 1;
