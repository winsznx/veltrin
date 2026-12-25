import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { BROKEN_SALE_VAULT_WASM, FIRST_COLLECTION_WASM, FIRST_VAULT_WASM, SALE_VAULT_WASM, VAULT_WASM } from "@veltrin/chains/network";
import brokenSaleVault from "../../../evidence/deploy/vault-d5286a90cc60.json" with { type: "json" };
import sellingVault from "../../../evidence/deploy/vault-15cc1aa8b5f4.json" with { type: "json" };
import { refusal } from "../test/fake-chain.ts";
import { knownVault, type ContractReads, type VaultConfig } from "./testnet.ts";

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
