import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { BLEND_POOL, BLEND_POOLS, blendPool, BROKEN_SALE_VAULT_WASM, FIRST_COLLECTION_WASM, FIRST_VAULT_WASM, SALE_VAULT_WASM, VAULT_WASM, type BlendPool } from "@veltrin/chains/network";
import { checkPrices, type AssetPrices, type PriceCheck } from "@veltrin/domain/prices";
import brokenSaleVault from "../../../evidence/deploy/vault-d5286a90cc60.json" with { type: "json" };
import sellingVault from "../../../evidence/deploy/vault-15cc1aa8b5f4.json" with { type: "json" };
import { refusal } from "../test/fake-chain.ts";
import { knownVault, LIQUIDATING, poolPriceCheck, RETIRED_POOL, sponsoredOwner, type ContractReads, type VaultConfig } from "./testnet.ts";

/** The selling vault as `scripts/deploy.ts` recorded it: its address, owner, code and config. */
const VAULT = sellingVault.vault.address;
const CONFIG: VaultConfig = {
  owner: sellingVault.vault.owner,
  pool: sellingVault.config.pool,
  usdc: sellingVault.config.usdc,
  messenger: sellingVault.config.messenger,
  router: sellingVault.config.router,
  collection_wasm: Buffer.from(sellingVault.config.collectionWasm, "hex"),
};

const reads = ({ wasm = VAULT_WASM, config = CONFIG }: { wasm?: string; config?: VaultConfig } = {}): ContractReads => ({
  wasm: async () => wasm,
  config: async () => config,
});

test("the deployed selling vault is known and can sell", async () => {
  // #when the recorded vault is checked
  const { sells } = await knownVault(VAULT, reads());

  // #then its code is the current one and its router is Soroswap's
  assert.equal(sells, true);
});

test("a vault on the first code is known but can't sell", async () => {
  // #given the same wiring on the code the demo vault runs
  const config = { ...CONFIG, collection_wasm: Buffer.from(FIRST_COLLECTION_WASM, "hex") };
  const { sells } = await knownVault(VAULT, reads({ wasm: FIRST_VAULT_WASM, config }));

  // #then it is served without the sale
  assert.equal(sells, false);
});

test("the vault on the broken sale's code is served, but without the sale", async () => {
  // #given CB37XSPU as its deploy recorded it, wired like the selling vault and pointed at Soroswap
  const config = { ...CONFIG, router: brokenSaleVault.config.router };

  // #when it is checked
  const { sells } = await knownVault(brokenSaleVault.vault.address, reads({ wasm: BROKEN_SALE_VAULT_WASM, config }));

  // #then its owner can reach it, and the planner gets no sale to offer
  assert.equal(sells, false);
});

test("a contract running other code is refused, naming its wasm", async () => {
  // #given a contract with the vault's config but code this API never built
  const stranger = "ab".repeat(32);

  // #then it is refused
  assert.deepEqual(await refusal(knownVault(VAULT, reads({ wasm: stranger }))), [422, `${VAULT} runs code this API doesn't know (wasm ${stranger})`]);
});

test("a vault wired to another pool is refused", async () => {
  // #given the right code pointed at a pool this API doesn't use
  const config = { ...CONFIG, pool: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" };

  // #then it is refused
  assert.equal((await refusal(knownVault(VAULT, reads({ config }))))[0], 422);
});

test("a vault that opens invoice addresses with other code is refused", async () => {
  // #given the right vault code whose collection could report any amount it liked
  const config = { ...CONFIG, collection_wasm: Buffer.alloc(32, 0xab) };

  // #then it is refused
  assert.deepEqual(await refusal(knownVault(VAULT, reads({ config }))), [422, `${VAULT} opens its invoice addresses with code this API doesn't know`]);
});

test("a vault on the first code must use the first invoice-address code", async () => {
  // #given the demo vault's code paired with the newer collection
  const mismatched = knownVault(VAULT, reads({ wasm: FIRST_VAULT_WASM }));

  // #then it is refused
  assert.equal((await refusal(mismatched))[0], 422);
});

test("a vault names the owner its own config holds, whoever asks about it", async () => {
  // #given the right vault whose config names an account other than the recorded owner
  const someoneElse = Keypair.random().publicKey();

  // #when it is checked
  const { config } = await knownVault(VAULT, reads({ config: { ...CONFIG, owner: someoneElse } }));

  // #then that account, and only it, is who must sign for it
  assert.equal(config.owner, someoneElse);
});

test("an address with no contract is refused as no vault", async () => {
  // #given an RPC that has no contract instance there, rejecting the way the Stellar SDK does
  const missing: ContractReads = {
    wasm: () => Promise.reject({ code: 404, message: "Could not obtain contract instance from server" }),
    config: () => Promise.reject(new Error("simulation failed")),
  };

  // #then the caller is told there is no vault
  assert.deepEqual(await refusal(knownVault(VAULT, missing)), [404, `there is no vault at ${VAULT}`]);
});

test("an RPC failure is thrown as it is, never reported as no vault", async () => {
  // #given an RPC that is down
  const down: ContractReads = {
    wasm: () => Promise.reject(new Error("fetch failed")),
    config: async () => CONFIG,
  };

  // #then the error reaches the caller
  await assert.rejects(knownVault(VAULT, down), /fetch failed/);
});

test("the code hash this API calls the first working sale is the one CBE4MCWS was deployed with", () => {
  assert.equal(sellingVault.code.find(({ name }) => name === "vault")?.hash, SALE_VAULT_WASM);
});

test("a vault on the first working sale's code is still served with its sale", async () => {
  // #given CBE4MCWS as recorded, running the code before measured sweeps and events
  const { sells } = await knownVault(VAULT, reads({ wasm: SALE_VAULT_WASM }));

  // #then its owner can still sell through it
  assert.equal(sells, true);
});

test("a vault is served on the pool its own config names, from every pool a vault was deployed on", async () => {
  // #given the selling vault's config, wired to the v2 pool it was deployed on
  // #when it is checked
  const { pool } = await knownVault(VAULT, reads());

  // #then the API reads it against that pool, from the list of every Veltrin pool
  assert.equal(pool.address, CONFIG.pool);
  assert.equal(BLEND_POOLS.includes(pool), true);
});

const passing: PriceCheck = { checkedAt: 1, ok: true, blockers: [], assets: [] };
const pool = (retired: boolean): BlendPool => ({ address: "C", version: "v2", stack: "official", secondOpinions: ["RedStone"], collateralNeeds: 1, retired });

test("a retired pool refuses new credit even when its prices pass", () => {
  // #given a passing price check
  // #when credit on a retired pool and on a live one is checked
  const retired = poolPriceCheck(pool(true), passing);
  const live = poolPriceCheck(pool(false), passing);

  // #then only the retired pool blocks, and says repaying and withdrawing still work
  assert.deepEqual([retired.ok, retired.blockers], [false, [RETIRED_POOL]]);
  assert.deepEqual([live.ok, live.blockers], [true, []]);
});

test("a retired pool keeps the price check's own blockers after its own", () => {
  // #given a price check that already blocks
  const failing: PriceCheck = { ...passing, ok: false, blockers: ["XLM: the pool's price is out of date"] };

  // #when credit on a retired pool is checked
  // #then both reasons are reported, the retirement first
  assert.deepEqual(poolPriceCheck(pool(true), failing).blockers, [RETIRED_POOL, "XLM: the pool's price is out of date"]);
});

test("credit on the pool new vaults use stops when RedStone's price is over 2% from the pool's", () => {
  // #given the v2.1 pool as the API lists it, and XLM priced by the pool at its recorded 0.1092584 USD
  const listed = blendPool(BLEND_POOL);
  assert.ok(listed);
  const now = 1_798_478_000;
  const xlm = (redstone: bigint): AssetPrices[] => [
    {
      asset: "XLM",
      symbol: "XLM",
      needed: listed.collateralNeeds,
      pool: { price: 1_092_584n, decimals: 7, timestamp: now },
      independent: listed.secondOpinions.map((source) => ({ source, quote: { price: redstone, decimals: 8, timestamp: now }, maxAgeSeconds: 90_000 })),
    },
  ];

  // #when credit is checked with RedStone 3% above the pool, and with RedStone at its recorded 21 basis points below
  const apart = poolPriceCheck(listed, checkPrices(xlm(11_253_615n), now));
  const close = poolPriceCheck(listed, checkPrices(xlm(10_902_744n), now));

  // #then only the gap from RedStone stops credit
  assert.deepEqual([apart.ok, apart.blockers, close.ok], [false, ["XLM: the pool's price is 300 basis points from RedStone"], true]);
});

test("the fee relay pays for a vault wired the way Veltrin deploys it, and learns its owner", async () => {
  // #given the deployed vault's config
  // #then its owner is the one the config names
  assert.equal(await sponsoredOwner(VAULT, reads()), CONFIG.owner);
});

test("the fee relay refuses a vault that sells through another router", async () => {
  // #given the right vault code pointed at a contract someone else wrote
  const config = { ...CONFIG, router: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" };

  // #then it's refused
  assert.deepEqual(await refusal(sponsoredOwner(VAULT, reads({ config }))), [422, `${VAULT} sells through a router Veltrin doesn't use`]);
});

test("a running liquidation stops new credit even when the prices pass", () => {
  // #given a live pool and a passing price check
  // #when credit is checked while an auction is open on the vault
  const checked = poolPriceCheck(pool(false), passing, true);

  // #then the liquidation is the reason
  assert.deepEqual([checked.ok, checked.blockers], [false, [LIQUIDATING]]);
});
