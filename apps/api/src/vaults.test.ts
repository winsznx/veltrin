import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { register } from "@veltrin/store/transfers";
import { NOW, OWNER, VAULT, fakeChain, refusal } from "../test/fake-chain.ts";
import { Prepared, prepareAction, prepareDeploy, readAction, readPosition, relay } from "./vaults.ts";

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

test("only a transaction this API prepared, signed by its owner, is relayed, and only once", async () => {
  const { chain, sent } = fakeChain();
  const prepared = new Prepared();
  const { hash } = await prepareAction(chain, prepared, VAULT, { kind: "repay", amount: 1_000_000n }, NOW);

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

test("a prepared transaction can't be relayed after its signing window", async () => {
  const { chain } = fakeChain();
  const prepared = new Prepared();
  const { hash } = await prepareAction(chain, prepared, VAULT, { kind: "set_paused", paused: true }, NOW);
  assert.equal((await refusal(relay(chain, prepared, { transaction: `${OWNER}:${hash}` }, NOW + 5 * 60_000)))[0], 409);
});

test("a transaction the network accepted but hasn't confirmed is never reported as nothing changed", async () => {
  const { chain, state } = fakeChain();
  const prepared = new Prepared();
  const { hash } = await prepareAction(chain, prepared, VAULT, { kind: "withdraw_cash", amount: 1_000_000n }, NOW);
  state.unconfirmed = true;
  const result = await relay(chain, prepared, { transaction: `${OWNER}:${hash}` }, NOW);
  assert.equal(result.confirmed, false);
  assert.equal(result.hash, hash);
});

test("an account gets one vault: a second deployment is refused", async () => {
  const { chain, state } = fakeChain();
  const prepared = new Prepared();
  const deploy = await prepareDeploy(chain, prepared, OWNER, NOW);
  assert.match(deploy.vault, /^C[A-Z2-7]{55}$/);
  assert.equal(deploy.signer, OWNER);
  state.deployed = true;
  assert.equal((await refusal(prepareDeploy(chain, prepared, OWNER, NOW)))[0], 409);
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
