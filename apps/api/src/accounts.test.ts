import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { ContextRule } from "@veltrin/chains/account-rules";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, VAULT_POLICY } from "@veltrin/chains/network";
import type { PolicySchedule } from "@veltrin/chains/policy";
import type { Call } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { reserveSponsorship } from "@veltrin/store/sponsored";
import { temporaryDatabase } from "@veltrin/store/testing";
import { accountBirth, accountRules, prepareNewPasskey, prepareRecoveryRule, prepareRuleRemoval, prepareSeparation, type AccountChain } from "./accounts.ts";
import { RequestError } from "./payments.ts";

const ACCOUNT = "CDPYD3Z67GTNV3G725G7ITRFJI2TXJDNTL6E5Z2GL3FGY3QNJGSIP743";
const RECOVERY = Keypair.random().publicKey();
const VAULT = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";
const PUBLIC_KEY = Buffer.from(Uint8Array.from({ length: 65 }, (_, index) => (index === 0 ? 4 : index))).toString("base64url");
const CREDENTIAL = Buffer.from([1, 2, 3, 4]).toString("base64url");

const defaultRule: ContextRule = { id: 0, name: "Veltrin", context: { kind: "default" }, validUntil: null, signers: [{ kind: "passkey", credentialId: "AAAA", publicKey: PUBLIC_KEY }], signerIds: [0], policies: [] };
const recoveryRule: ContextRule = { id: 1, name: "Recovery", context: { kind: "call", contract: ACCOUNT }, validUntil: null, signers: [{ kind: "ed25519", publicKey: RECOVERY }], signerIds: [1], policies: [] };

function fakeAccount(rules: ContextRule[], wasm: string | null = SMART_ACCOUNT_WASM, limits: Record<number, PolicySchedule> = {}) {
  const built: Call[] = [];
  const chain: AccountChain = {
    wasmOf: async () => wasm,
    rulesOf: async () => rules,
    limitsOf: async (_, ruleId) => limits[ruleId] ?? null,
    buildForSigners: async (call) => {
      built.push(call);
      return { func: `func:${call.method}`, auth: [`auth:${call.method}`] };
    },
  };
  return { chain, built };
}

const refusal = (status: number, message: RegExp) => (error: unknown) => error instanceof RequestError && error.status === status && message.test(error.message);

test("an account's rules are read from the chain as they stand", async () => {
  // #given a passkey account with its default and recovery rules
  const { chain } = fakeAccount([defaultRule, recoveryRule]);

  // #then both come back for the account, with no policy limits
  assert.deepEqual(await accountRules(chain, ACCOUNT), { account: ACCOUNT, rules: [defaultRule, recoveryRule].map((rule) => ({ ...rule, limits: null })) });
});

test("a rule Veltrin's vault policy guards comes back with the cap and period the policy holds for it", async () => {
  // #given an automatic repayment rule whose policy holds a 25 USDC daily cap for Veltrin's scheduler key
  const scheduler = Keypair.random();
  const repayRule: ContextRule = {
    id: 2,
    name: "Automatic repayment",
    context: { kind: "call", contract: VAULT },
    validUntil: null,
    signers: [{ kind: "ed25519", publicKey: scheduler.publicKey() }],
    signerIds: [2],
    policies: [VAULT_POLICY],
  };
  const held: PolicySchedule = {
    kind: "repay",
    vault: VAULT,
    maxAmount: 250_000_000n,
    periodSeconds: 86_400,
    notBefore: 1_767_000_000,
    scheduler: { verifier: ED25519_VERIFIER, publicKey: Buffer.from(scheduler.rawPublicKey()).toString("hex") },
    payout: null,
    lastPaid: 1_767_003_600,
  };
  const { chain } = fakeAccount([defaultRule, repayRule], SMART_ACCOUNT_WASM, { 2: held });

  // #when the account's rules are read
  const { rules } = await accountRules(chain, ACCOUNT);

  // #then the repay rule carries the policy's limits, in USDC, with the scheduler as its public address
  assert.deepEqual(rules[1]?.limits, {
    kind: "repay",
    vault: VAULT,
    cap: "25.0000000",
    periodSeconds: 86_400,
    notBefore: "2025-12-29T09:20:00.000Z",
    scheduler: { verifier: ED25519_VERIFIER, publicKey: scheduler.publicKey() },
    payout: null,
    lastPaid: "2025-12-29T10:20:00.000Z",
  });
});

test("a contract that isn't Veltrin's smart account code has no rules to show", async () => {
  // #given a contract running other code
  const { chain } = fakeAccount([], "ab".repeat(32));

  // #then the lookup is refused
  await assert.rejects(accountRules(chain, ACCOUNT), refusal(422, /isn't a smart account Veltrin supports/));
});

test("the recovery rule comes back as the account's call, for its passkey to sign", async () => {
  // #given an account with only its default rule
  const { chain, built } = fakeAccount([defaultRule]);

  // #when the owner asks to add a recovery key
  const prepared = await prepareRecoveryRule(chain, ACCOUNT, { publicKey: RECOVERY });

  // #then the account's add_context_rule is built and returned with its auth entry
  assert.deepEqual(
    { prepared, built: built.map(({ contract, method }) => ({ contract, method })) },
    { prepared: { label: "Add your recovery key", signer: ACCOUNT, func: "func:add_context_rule", auth: ["auth:add_context_rule"] }, built: [{ contract: ACCOUNT, method: "add_context_rule" }] },
  );
});

test("an account keeps one recovery key", async () => {
  // #given an account that already has one
  const { chain, built } = fakeAccount([defaultRule, recoveryRule]);

  // #then a second is refused and nothing is built
  await assert.rejects(prepareRecoveryRule(chain, ACCOUNT, { publicKey: Keypair.random().publicKey() }), refusal(409, /already has a recovery key/));
  assert.equal(built.length, 0);
});

test("a new passkey comes back as a rule of its own, for the recovery key to sign", async () => {
  // #given an account with a recovery key
  const { chain, built } = fakeAccount([defaultRule, recoveryRule]);

  // #when a new device's passkey asks to join
  const prepared = await prepareNewPasskey(chain, ACCOUNT, { publicKey: PUBLIC_KEY, credentialId: CREDENTIAL });

  // #then the call adds a rule, and never a signer beside the first passkey
  assert.deepEqual(
    { prepared, method: built[0]?.method },
    { prepared: { label: "Add this device's passkey", signer: ACCOUNT, func: "func:add_context_rule", auth: ["auth:add_context_rule"] }, method: "add_context_rule" },
  );
});

test("a second recovery key is built only when the owner is replacing the first", async () => {
  // #given an account with a recovery key
  const { chain, built } = fakeAccount([defaultRule, recoveryRule]);

  // #when the owner asks to replace it
  await prepareRecoveryRule(chain, ACCOUNT, { publicKey: Keypair.random().publicKey(), replace: true });

  // #then the new key's rule is built beside the old one
  assert.deepEqual(built.map(({ method }) => method), ["add_context_rule"]);
});

const passkeyRule = (id: number, ...credentials: string[]): ContextRule => ({
  ...defaultRule,
  id,
  signers: credentials.map((credentialId) => ({ kind: "passkey" as const, credentialId, publicKey: PUBLIC_KEY })),
  signerIds: credentials.map((_, index) => index + 10 * id),
});

test("passkeys sharing a rule are given their own first, then taken off it", async () => {
  // #given an account whose two passkeys share rule 0, before and after the second has its own rule
  const shared = passkeyRule(0, "AAAA", "BBBB");
  const before = fakeAccount([shared, recoveryRule]);
  const after = fakeAccount([shared, recoveryRule, passkeyRule(2, "BBBB")]);

  // #when each is asked for the next step
  await prepareSeparation(before.chain, ACCOUNT);
  await prepareSeparation(after.chain, ACCOUNT);

  // #then the first adds a rule and the second removes the signer
  assert.deepEqual([before.built[0]?.method, after.built[0]?.method], ["add_context_rule", "remove_signer"]);
});

test("an account whose passkeys each sign alone has nothing to separate", async () => {
  const { chain } = fakeAccount([passkeyRule(0, "AAAA"), recoveryRule, passkeyRule(2, "BBBB")]);
  assert.deepEqual(await prepareSeparation(chain, ACCOUNT), { next: null });
});

test("a passkey's rule can be removed while another passkey still signs alone", async () => {
  // #given an account with two passkeys on rules of their own
  const { chain, built } = fakeAccount([passkeyRule(0, "AAAA"), passkeyRule(2, "BBBB")]);

  // #when the first is removed
  await prepareRuleRemoval(chain, ACCOUNT, 0);

  // #then the call removes its whole rule
  assert.equal(built[0]?.method, "remove_context_rule");
});

test("the only passkey that signs alone can't be removed", async () => {
  const { chain } = fakeAccount([passkeyRule(0, "AAAA"), recoveryRule]);
  await assert.rejects(prepareRuleRemoval(chain, ACCOUNT, 0), refusal(409, /only passkey/));
});

test("a scheduler's rule can always be removed, whether or not Veltrin has a record of it", async () => {
  // #given a rule Veltrin's scheduler key signs under
  const { chain, built } = fakeAccount([passkeyRule(0, "AAAA"), { ...recoveryRule, id: 3, context: { kind: "call", contract: VAULT }, policies: [VAULT_POLICY] }]);

  // #when its removal is asked for
  await prepareRuleRemoval(chain, ACCOUNT, 3);

  // #then the call removes the rule
  assert.equal(built[0]?.method, "remove_context_rule");
});

test("an account without a recovery key can't add a passkey this way", async () => {
  // #given an account with only its passkey
  const { chain } = fakeAccount([defaultRule]);

  // #then the new passkey is refused
  await assert.rejects(prepareNewPasskey(chain, ACCOUNT, { publicKey: PUBLIC_KEY, credentialId: CREDENTIAL }), refusal(409, /no recovery key/));
});

test("a passkey that already signs for the account isn't added twice", async () => {
  // #given the default rule already holds that credential
  const { chain } = fakeAccount([{ ...defaultRule, signers: [{ kind: "passkey", credentialId: CREDENTIAL, publicKey: PUBLIC_KEY }] }, recoveryRule]);

  // #then it's refused
  await assert.rejects(prepareNewPasskey(chain, ACCOUNT, { publicKey: PUBLIC_KEY, credentialId: CREDENTIAL }), refusal(409, /already signs/));
});

test("a public key that isn't a 65-byte uncompressed P-256 key is refused", async () => {
  // #given a 33-byte compressed key
  const { chain } = fakeAccount([defaultRule, recoveryRule]);
  const compressed = Buffer.alloc(33, 2).toString("base64url");

  // #then it's refused before anything is read
  await assert.rejects(prepareNewPasskey(chain, ACCOUNT, { publicKey: compressed, credentialId: CREDENTIAL }), refusal(400, /uncompressed P-256/));
});

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

test("an account the fee relay deployed points to the transactions it sent to deploy it", async () => {
  // #given two deployments of the same account booked by the relay, the second after the first failed
  const account = StrKey.encodeContract(randomBytes(32));
  const hashes = [randomBytes(32).toString("hex"), randomBytes(32).toString("hex")];
  const caps = { perDay: 1_000_000_000n, perHour: 300, perContractPerHour: 30 };
  for (const [index, hash] of hashes.entries())
    await reserveSponsorship(sql, { hash, contract: account, maxFee: 100n, validUntil: new Date(), deployed: account }, caps, new Date(Date.UTC(2026, 11, 29, 12, index)));

  // #when its birth is asked for
  const birth = await accountBirth(sql, account);

  // #then both are named, oldest first, for the page to read from the network
  assert.deepEqual(birth, { hashes });
});

test("an account the fee relay never deployed has no birth to point to", async () => {
  // #given an account with no sponsored deployment
  const account = StrKey.encodeContract(randomBytes(32));

  // #when its birth is asked for
  const refused = await accountBirth(sql, account).catch((error: unknown) => error);

  // #then it's a 404
  assert.equal(refused instanceof RequestError && refused.status, 404);
});
