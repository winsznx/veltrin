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
import { accountBirth, accountRules, prepareNewPasskey, prepareRecoveryRule, type AccountChain } from "./accounts.ts";
import { RequestError } from "./payments.ts";

const ACCOUNT = "CDPYD3Z67GTNV3G725G7ITRFJI2TXJDNTL6E5Z2GL3FGY3QNJGSIP743";
const RECOVERY = Keypair.random().publicKey();
const VAULT = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";
const PUBLIC_KEY = Buffer.from(Uint8Array.from({ length: 65 }, (_, index) => (index === 0 ? 4 : index))).toString("base64url");
const CREDENTIAL = Buffer.from([1, 2, 3, 4]).toString("base64url");

const defaultRule: ContextRule = { id: 0, name: "Veltrin", context: { kind: "default" }, validUntil: null, signers: [{ kind: "passkey", credentialId: "AAAA", publicKey: PUBLIC_KEY }], policies: [] };
const recoveryRule: ContextRule = { id: 1, name: "Recovery", context: { kind: "call", contract: ACCOUNT }, validUntil: null, signers: [{ kind: "ed25519", publicKey: RECOVERY }], policies: [] };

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

test("a new passkey comes back as the default rule's add_signer, with the recovery rule that signs it", async () => {
  // #given an account with a recovery key
  const { chain, built } = fakeAccount([defaultRule, recoveryRule]);

  // #when a new device's passkey asks to join
  const prepared = await prepareNewPasskey(chain, ACCOUNT, { publicKey: PUBLIC_KEY, credentialId: CREDENTIAL });

  // #then the recovery key's rule id comes back with the call
  assert.deepEqual(
    { prepared, method: built[0]?.method },
    { prepared: { label: "Add this device's passkey", signer: ACCOUNT, func: "func:add_signer", auth: ["auth:add_signer"], recoveryRule: 1 }, method: "add_signer" },
  );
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
    await reserveSponsorship(sql, { hash, contract: account, maxFee: 100n, deployed: account }, caps, new Date(Date.UTC(2026, 11, 29, 12, index)));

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
