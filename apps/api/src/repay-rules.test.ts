import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Keypair, scValToNative, StrKey } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, VAULT_POLICY } from "@veltrin/chains/network";
import type { PolicySchedule } from "@veltrin/chains/policy";
import type { Call } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { RequestError } from "./payments.ts";
import {
  askForAutomaticRepayment,
  askToRemoveAutomaticRepayment,
  confirmAutomaticRepayment,
  confirmAutomaticRepaymentRemoved,
  getRepayRule,
  schedulerSigner,
  type RepayRuleChain,
} from "./repay-rules.ts";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const SCHEDULER = Keypair.random().publicKey();
const scheduler = schedulerSigner(SCHEDULER);
const contract = (): string => StrKey.encodeContract(Keypair.random().rawPublicKey());

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

/** One vault and its owner as the chain sees them. `rules` is what the account's rules hold. */
function fakeChain({ owner = contract(), wasm = SMART_ACCOUNT_WASM } = {}) {
  const rules = new Map<number, PolicySchedule>();
  const built: Call[] = [];
  const chain: RepayRuleChain = {
    ownerOf: async () => owner,
    wasmOf: async () => wasm,
    schedule: async (_wallet, ruleId) => rules.get(ruleId) ?? null,
    rulesOf: async () => [...rules.keys()].map((id) => ({ id, name: "rule", context: { kind: "default" }, validUntil: null, signers: [], signerIds: [], policies: [VAULT_POLICY] })),
    buildForSigners: async (call) => {
      built.push(call);
      return { func: `func:${call.method}`, auth: [`auth:${call.contract}`] };
    },
  };
  return { chain, owner, rules, built };
}

/** The schedule the account holds once the owner signs what was asked. */
const installed = (vault: string, maxAmount: bigint, overrides: Partial<PolicySchedule> = {}): PolicySchedule => ({
  kind: "repay",
  vault,
  maxAmount,
  periodSeconds: 86_400,
  notBefore: Math.floor(NOW / 1000),
  scheduler: { verifier: ED25519_VERIFIER, publicKey: Buffer.from(StrKey.decodeEd25519PublicKey(SCHEDULER)).toString("hex") },
  payout: null,
  lastPaid: null,
  ...overrides,
});

const refusedWith = (status: number) => (error: unknown) => error instanceof RequestError && error.status === status;

test("asking for a cap returns the account call that installs it for the owner to sign", async () => {
  // #given
  const vault = contract();
  const { chain, owner, built } = fakeChain();
  // #when
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "2.5" }, NOW);
  // #then
  assert.deepEqual([asked.status, asked.cap, asked.func, built[0]?.contract, built[0]?.method], ["asked", "2.5000000", "func:add_context_rule", owner, "add_context_rule"]);
});

test("a vault an account owns can't repay automatically", async () => {
  // #given
  const { chain } = fakeChain({ owner: Keypair.random().publicKey() });
  // #when
  const asking = askForAutomaticRepayment(sql, chain, scheduler, contract(), { cap: "1" }, NOW);
  // #then
  await assert.rejects(asking, refusedWith(422));
});

test("a contract owner that isn't the supported smart account is refused", async () => {
  // #given
  const { chain } = fakeChain({ wasm: "00".repeat(32) });
  // #when
  const asking = askForAutomaticRepayment(sql, chain, scheduler, contract(), { cap: "1" }, NOW);
  // #then
  await assert.rejects(asking, refusedWith(422));
});

test("an account whose rule already repays the vault can't ask for a second one Veltrin has no record of the first of", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  rules.set(3, installed(vault, 10_000_000n));
  // #when
  const asking = askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  // #then
  await assert.rejects(asking, refusedWith(409));
});

test("a rule that repays another vault doesn't stop this one's", async () => {
  // #given
  const { chain, rules } = fakeChain();
  rules.set(3, installed(contract(), 10_000_000n));
  // #when
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, contract(), { cap: "1" }, NOW);
  // #then
  assert.equal(asked.status, "asked");
});

test("a server without a scheduler key offers no automatic repayment", async () => {
  // #given
  const { chain } = fakeChain();
  // #when
  const asking = askForAutomaticRepayment(sql, chain, null, contract(), { cap: "1" }, NOW);
  // #then
  await assert.rejects(asking, refusedWith(503));
});

test("a cap of zero is refused", async () => {
  // #given
  const { chain } = fakeChain();
  // #when
  const asking = askForAutomaticRepayment(sql, chain, scheduler, contract(), { cap: "0" }, NOW);
  // #then
  await assert.rejects(asking, refusedWith(400));
});

test("the rule goes live once the account holds exactly what was asked", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "2.5" }, NOW);
  rules.set(3, installed(vault, 25_000_000n));
  // #when
  const confirmed = await confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 3 });
  // #then
  assert.deepEqual([confirmed.status, confirmed.ruleId, (await getRepayRule(sql, scheduler, vault)).rule?.id], ["live", 3, asked.id]);
});

test("a rule with a higher cap than asked is never turned on", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "2.5" }, NOW);
  rules.set(1, installed(vault, 250_000_000n));
  // #when
  const confirming = confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 1 });
  // #then
  await assert.rejects(confirming, refusedWith(422));
});

test("a rule naming another signer is never turned on", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  rules.set(1, installed(vault, 10_000_000n, { scheduler: { verifier: ED25519_VERIFIER, publicKey: "11".repeat(32) } }));
  // #when
  const confirming = confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 1 });
  // #then
  await assert.rejects(confirming, refusedWith(422));
});

test("a second cap waits until the first rule is removed", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  rules.set(1, installed(vault, 10_000_000n));
  await confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 1 });
  // #when
  const asking = askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "2" }, NOW);
  // #then
  await assert.rejects(asking, refusedWith(409));
});

test("removing the rule asks the owner to sign remove_context_rule for it", async () => {
  // #given
  const vault = contract();
  const { chain, rules, built } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  rules.set(7, installed(vault, 10_000_000n));
  await confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 7 });
  // #when
  const removing = await askToRemoveAutomaticRepayment(sql, chain, vault);
  // #then
  assert.deepEqual([removing.func, built.at(-1)?.method, scValToNative(built.at(-1)!.args![0]!)], ["func:remove_context_rule", "remove_context_rule", 7]);
});

test("the rule stays live while the account still has it", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  rules.set(1, installed(vault, 10_000_000n));
  await confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 1 });
  // #when
  const dropping = confirmAutomaticRepaymentRemoved(sql, chain, vault, asked.id);
  // #then
  await assert.rejects(dropping, refusedWith(409));
});

test("the rule is dropped once the account no longer has it", async () => {
  // #given
  const vault = contract();
  const { chain, rules } = fakeChain();
  const asked = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  rules.set(1, installed(vault, 10_000_000n));
  await confirmAutomaticRepayment(sql, chain, scheduler, vault, asked.id, { ruleId: 1 });
  rules.delete(1);
  // #when
  const dropped = await confirmAutomaticRepaymentRemoved(sql, chain, vault, asked.id);
  // #then
  assert.deepEqual([dropped.status, (await getRepayRule(sql, scheduler, vault)).rule], ["removed", null]);
});

test("a stranger's identical ask confirmed first doesn't stop the owner's page from seeing the rule on", async () => {
  // #given two asks for one vault in the same second, and the stranger's confirmed with the owner's rule 4
  const vault = contract();
  const { chain, rules } = fakeChain();
  const mine = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  const theirs = await askForAutomaticRepayment(sql, chain, scheduler, vault, { cap: "1" }, NOW);
  rules.set(4, installed(vault, 10_000_000n));
  await confirmAutomaticRepayment(sql, chain, scheduler, vault, theirs.id, { ruleId: 4 });

  // #when the owner confirms their own ask
  const confirmed = await confirmAutomaticRepayment(sql, chain, scheduler, vault, mine.id, { ruleId: 4 });

  // #then the rule is on, under the id their account gave it
  assert.deepEqual([confirmed.status, confirmed.ruleId], ["live", 4]);
});
