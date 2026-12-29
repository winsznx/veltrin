import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import type { ContextRule } from "@veltrin/chains/account-rules";
import { SMART_ACCOUNT_WASM } from "@veltrin/chains/network";
import type { Call } from "@veltrin/chains/stellar";
import { accountRules, prepareNewPasskey, prepareRecoveryRule, type AccountChain } from "./accounts.ts";
import { RequestError } from "./payments.ts";

const ACCOUNT = "CDPYD3Z67GTNV3G725G7ITRFJI2TXJDNTL6E5Z2GL3FGY3QNJGSIP743";
const RECOVERY = Keypair.random().publicKey();
const PUBLIC_KEY = Buffer.from(Uint8Array.from({ length: 65 }, (_, index) => (index === 0 ? 4 : index))).toString("base64url");
const CREDENTIAL = Buffer.from([1, 2, 3, 4]).toString("base64url");

const defaultRule: ContextRule = { id: 0, name: "Veltrin", context: { kind: "default" }, validUntil: null, signers: [{ kind: "passkey", credentialId: "AAAA", publicKey: PUBLIC_KEY }], policies: [] };
const recoveryRule: ContextRule = { id: 1, name: "Recovery", context: { kind: "call", contract: ACCOUNT }, validUntil: null, signers: [{ kind: "ed25519", publicKey: RECOVERY }], policies: [] };

function fakeAccount(rules: ContextRule[], wasm: string | null = SMART_ACCOUNT_WASM) {
  const built: Call[] = [];
  const chain: AccountChain = {
    wasmOf: async () => wasm,
    rulesOf: async () => rules,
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

  // #then both come back for the account
  assert.deepEqual(await accountRules(chain, ACCOUNT), { account: ACCOUNT, rules: [defaultRule, recoveryRule] });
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
