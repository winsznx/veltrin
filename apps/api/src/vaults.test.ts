import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { vaultOf, vaultsOf } from "@veltrin/chains/addresses";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { USDC } from "@veltrin/domain/testing";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { register } from "@veltrin/store/transfers";
import { NOW, OWNER, VAULT, fakeChain, refusal } from "../test/fake-chain.ts";
import { Prepared, prepareAction, prepareDeploy, readAction, readPosition, relay, vaultFor, type VaultChain } from "./vaults.ts";

const STRANGER = Keypair.random().publicKey();

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

test("an action is read exactly, and anything outside the vault's terms is refused", async () => {
  assert.deepEqual(readAction({ action: "deposit", asset: "XLM", amount: "250.5" }), {
    kind: "deposit",
    asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    amount: 2_505_000_000n,
  });
  assert.deepEqual(readAction({ action: "set_rule", repayBps: 5000, reserveBps: 2000, maxRepay: "100" }), {
    kind: "set_rule",
    repayBps: 5000,
    reserveBps: 2000,
    maxRepay: 1_000_000_000n,
  });
  assert.match((await refusal(() => readAction({ action: "set_rule", repayBps: 8000, reserveBps: 3000, maxRepay: "1" })))[1], /10000/);
  assert.match((await refusal(() => readAction({ action: "deposit", asset: "BTC", amount: "1" })))[1], /XLM/);
  assert.match((await refusal(() => readAction({ action: "repay", amount: "0" })))[1], /above zero/);
  assert.match((await refusal(() => readAction({ action: "withdraw_everything" })))[1], /action must be/);
});

type PreparedAction = Awaited<ReturnType<typeof prepareAction>>;

/** The transaction a Stellar account signs, which is what these tests prepare. */
function forWallet(prepared: PreparedAction): Extract<PreparedAction, { hash: string }> {
  if (!("hash" in prepared)) throw new Error("expected a transaction for a Stellar account to sign");
  return prepared;
}

test("only a transaction this API prepared, signed by its owner, is relayed, and only once", async () => {
  const { chain, sent } = fakeChain();
  const prepared = new Prepared(sql);
  const { hash } = forWallet(await prepareAction(chain, prepared, VAULT, { kind: "repay", amount: 1_000_000n }, NOW));

  assert.deepEqual(await refusal(relay(chain, prepared, { transaction: `${OWNER}:${randomUUID()}` }, NOW)), [
    409,
    "this transaction wasn't prepared here or has expired. Ask for a new one",
  ]);
  assert.equal((await refusal(relay(chain, prepared, { transaction: `${STRANGER}:${hash}` }, NOW)))[0], 422);

  const result = await relay(chain, prepared, { transaction: `${OWNER}:${hash}` }, NOW);
  assert.equal(result.label, "Repay debt");
  assert.equal(result.confirmed, true);
  assert.equal((await refusal(relay(chain, prepared, { transaction: `${OWNER}:${hash}` }, NOW)))[0], 409);
  assert.deepEqual(sent, [`${OWNER}:${hash}`]);
});

test("a transaction prepared by one API instance is relayed by another, once", async () => {
  // #given a transaction one instance prepared, and a second instance sharing the database
  const { chain, sent } = fakeChain();
  const { hash } = forWallet(await prepareAction(chain, new Prepared(sql), VAULT, { kind: "repay", amount: 1_000_000n }, NOW));
  const other = new Prepared(sql);

  // #when the owner's signed envelope reaches the other instance twice at once
  const signed = { transaction: `${OWNER}:${hash}` };
  const outcomes = await Promise.allSettled([relay(chain, other, signed, NOW), relay(chain, other, signed, NOW)]);

  // #then exactly one relays it
  assert.deepEqual([outcomes.filter(({ status }) => status === "fulfilled").length, sent], [1, [`${OWNER}:${hash}`]]);
});

test("a prepared transaction can't be relayed after its signing window", async () => {
  const { chain } = fakeChain();
  const prepared = new Prepared(sql);
  const { hash } = forWallet(await prepareAction(chain, prepared, VAULT, { kind: "set_paused", paused: true }, NOW));
  assert.equal((await refusal(relay(chain, prepared, { transaction: `${OWNER}:${hash}` }, NOW + 5 * 60_000)))[0], 409);
});

test("a transaction the network accepted but hasn't confirmed is never reported as nothing changed", async () => {
  const { chain, state } = fakeChain();
  const prepared = new Prepared(sql);
  const { hash } = forWallet(await prepareAction(chain, prepared, VAULT, { kind: "withdraw_cash", amount: 1_000_000n }, NOW));
  state.unconfirmed = true;
  const result = await relay(chain, prepared, { transaction: `${OWNER}:${hash}` }, NOW);
  assert.equal(result.confirmed, false);
  assert.equal(result.hash, hash);
});

test("a smart account's action comes back as the call and the entries it signs, with nothing kept to relay", async () => {
  // #given a vault a smart account owns
  const { chain, built } = fakeChain();
  const account = vaultOf(OWNER);
  chain.readVault = async (vault, destination) => ({ ...(await fakeChain().chain.readVault(vault, destination)), owner: account });

  // #when its owner asks to repay
  const asked = await prepareAction(chain, new Prepared(sql), VAULT, { kind: "repay", amount: 1_000_000n }, NOW);

  // #then it gets the call to sign, not a transaction
  assert.deepEqual(asked, { label: "Repay debt", signer: account, func: "func:repay", auth: ["auth:repay"] });
  assert.deepEqual(built, [{ kind: "repay", amount: 1_000_000n }]);
});

test("a smart account's vault deployment comes back for the account to sign", async () => {
  const { chain } = fakeChain();
  const account = vaultOf(OWNER);
  const deploy = await prepareDeploy(chain, new Prepared(sql), account, NOW);
  assert.deepEqual(deploy, { vault: vaultOf(account), label: "Create your vault", signer: account, func: `func:deploy:${account}`, auth: [`auth:deploy:${account}`] });
});

test("an account gets one vault: a second deployment is refused", async () => {
  const { chain, state } = fakeChain();
  const prepared = new Prepared(sql);
  const deploy = await prepareDeploy(chain, prepared, OWNER, NOW);
  assert.match(deploy.vault, /^C[A-Z2-7]{55}$/);
  assert.equal(deploy.signer, OWNER);
  state.deployed = true;
  assert.equal((await refusal(prepareDeploy(chain, prepared, OWNER, NOW)))[0], 409);
});

/** The account's vault address at each salt the project used. */
function salted(owner: string): { current: string; second: string; first: string } {
  const [current, second, first] = vaultsOf(owner);
  assert.ok(current && second && first);
  return { current, second, first };
}

test("an owner whose only vault sits at the first salt finds it", async () => {
  // #given an account that deployed its vault before the salt last changed
  const { chain, open } = fakeChain();
  const { first } = salted(OWNER);
  open.add(first);

  // #then the lookup returns that vault as deployed
  assert.deepEqual(await vaultFor(chain, OWNER), { owner: OWNER, vault: first, deployed: true });
});

test("an owner with vaults at several salts is shown the newest", async () => {
  // #given an account with a vault at the first salt and one at the current salt
  const { chain, open } = fakeChain();
  const { current, first } = salted(OWNER);
  open.add(first);
  open.add(current);

  // #then the current one is the vault
  assert.equal((await vaultFor(chain, OWNER)).vault, current);
});

test("a smart account finds the vault it deployed", async () => {
  // #given a smart account whose vault sits at the current salt
  const { chain, open } = fakeChain();
  const account = vaultOf(OWNER);
  open.add(vaultOf(account));

  // #then the lookup returns that vault as deployed
  assert.deepEqual(await vaultFor(chain, account), { owner: account, vault: vaultOf(account), deployed: true });
});

test("a lookup for something that is neither an account nor a contract is refused", async () => {
  const { chain } = fakeChain();
  await assert.rejects(vaultFor(chain, "not-an-address"), /not a Stellar account or a smart account/);
});

test("an account with no vault is given the current salt's address to deploy", async () => {
  const { chain } = fakeChain();
  assert.deepEqual(await vaultFor(chain, OWNER), { owner: OWNER, vault: vaultOf(OWNER), deployed: false });
});

test("an owner of an older vault can still open one on the current code", async () => {
  // #given an account whose vault sits at the second salt
  const { chain, open } = fakeChain();
  open.add(salted(OWNER).second);

  // #when it asks to deploy
  const deploy = await prepareDeploy(chain, new Prepared(sql), OWNER, NOW);

  // #then the deployment is for the current salt's address
  assert.equal(deploy.vault, vaultOf(OWNER));
});

test("the position counts only money still moving as in transit", async () => {
  const { chain } = fakeChain();
  const base = { speed: "standard", sourceDomain: 27, destinationDomain: 6, sourceValidUntil: null, vault: VAULT, invoice: null } as const;
  await register(sql, { ...base, direction: "out", sourceTx: randomUUID(), recipient: "0xabc", amount: 5_000_000n });
  const delivered = await register(sql, { ...base, direction: "out", sourceTx: randomUUID(), recipient: "0xabc", amount: 7_000_000n });
  await sql`UPDATE transfers SET state = 'RECONCILED' WHERE id = ${delivered.id}`;

  const position = await readPosition(sql, chain, VAULT);
  assert.deepEqual(position.inTransit, { out: "5.000000", in: "0.000000", count: 1 });
  assert.equal(position.cash, "0.6000000");
  assert.equal(position.reserve, "0.2000000");
  assert.deepEqual(position.rule, { repayBps: 5000, reserveBps: 2000, maxRepay: "10.0000000" });
  assert.equal(position.collateral[0]!.symbol, "XLM");
});

test("a send that ends in an RPC error is reported as unconfirmed, since the network may have taken it", async () => {
  // #given an action the owner signed, and an RPC that fails after the send
  const { chain } = fakeChain();
  const prepared = new Prepared(sql);
  const { hash } = forWallet(await prepareAction(chain, prepared, VAULT, { kind: "repay", amount: 1n }, NOW));
  const failing: VaultChain = { ...chain, sendAndWait: async () => { throw new Error("Request failed with status code 503"); } };

  // #when it's relayed
  const result = await relay(failing, prepared, { transaction: `${OWNER}:${hash}` }, NOW);

  // #then nothing claims it didn't happen
  assert.equal(result.confirmed, false);
});

test("a vault holding XLM reads while the pool's oracle has no XLM price", async () => {
  // #given a pool whose oracle returned a price for USDC only
  const { chain } = fakeChain();
  const reading = await chain.readVault(VAULT, EVM_CHAINS["base-sepolia"]);
  const priced = { ...reading.situation.pool, prices: { [USDC]: 10_000_000n } };
  chain.readVault = async () => ({ ...reading, situation: { ...reading.situation, pool: priced } });

  // #when the position is read
  const position = await readPosition(sql, chain, VAULT);

  // #then it answers, with the XLM and its value unpriced
  assert.deepEqual([position.cash, position.health, position.collateral[0]!.value], ["0.6000000", null, null]);
});
