import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, mock, test } from "node:test";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import type { Call } from "../../../../packages/chains/src/call.ts";
import { askedProblem, askedRuleRemoval } from "../../../../packages/chains/src/asked.ts";
import type { AccountRule } from "./api.ts";
import { checkRecoveryKey, holdsRecoveryKey, prepareRuleRemoval, relay } from "./passkey.ts";
import { toBase64Url } from "./passkey-sign.ts";

afterEach(() => mock.restoreAll());

const ACCOUNT = StrKey.encodeContract(randomBytes(32));
const RECOVERY = Keypair.random();
const CREDENTIAL = toBase64Url(randomBytes(16));
const OWNER = { account: ACCOUNT, passkey: { credentialId: CREDENTIAL, publicKey: toBase64Url(randomBytes(65)) } };
const HASH = "ab".repeat(32);

const rule = (id: number, context: AccountRule["context"], signers: AccountRule["signers"]): AccountRule => ({ id, name: "", context, validUntil: null, signers, signerIds: signers.map((_, index) => index), policies: [], limits: null }) as AccountRule;
const passkey = (credentialId: string): AccountRule["signers"][number] => ({ kind: "passkey", credentialId, publicKey: OWNER.passkey.publicKey }) as AccountRule["signers"][number];
const recoveryKey = { kind: "ed25519", publicKey: RECOVERY.publicKey() } as AccountRule["signers"][number];
const EVERYTHING = { kind: "default" } as const;
const ITSELF = { kind: "call", contract: ACCOUNT } as const;

/** Answers the API and the network by the end of each path, and anything else with a 404. */
function answers(byPath: Record<string, unknown>): void {
  mock.method(globalThis, "fetch", (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const found = Object.entries(byPath).find(([path]) => url.endsWith(path));
    return Promise.resolve(found ? Response.json(found[1]) : Response.json({ error: "not found" }, { status: 404 }));
  });
}

/** The account's unsigned auth entry for one call, as the API builds it. */
const entryFor = ({ contract, method, args = [] }: Call): string =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: new Address(ACCOUNT).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args })),
      subInvocations: [],
    }),
  }).toXdr("base64");

const removal = (ruleId: number): Call => ({ contract: ACCOUNT, method: "remove_context_rule", args: [xdr.ScVal.scvU32(ruleId)] });

test("an API that builds the removal of another rule than the owner picked gets nothing signed", async () => {
  // #given an owner removing rule 2, and an API that builds the removal of rule 3
  answers({ "/rules/2/remove": { label: "Remove", signer: ACCOUNT, func: "", auth: [entryFor(removal(3))] }, "/rules": { account: ACCOUNT, rules: [rule(0, EVERYTHING, [passkey(CREDENTIAL)])] } });
  // #when it's readied for the passkey
  // #then it's refused before any prompt
  await assert.rejects(prepareRuleRemoval(OWNER, 2), /This isn't the change you asked for, so nothing was signed/);
});

test("a passkey that shares its rule is sent to the recovery page instead of signing half a call", async () => {
  // #given two passkeys on one rule
  answers({ "/rules/2/remove": { label: "Remove", signer: ACCOUNT, func: "", auth: [entryFor(removal(2))] }, "/rules": { account: ACCOUNT, rules: [rule(0, EVERYTHING, [passkey(CREDENTIAL), passkey(toBase64Url(randomBytes(16)))])] } });
  // #then the owner is told how to separate them
  await assert.rejects(prepareRuleRemoval(OWNER, 2), /shares its rule with another one/);
});

test("a passkey the account dropped is told to use the recovery key", async () => {
  // #given an account whose only passkey is another one
  answers({ "/rules/2/remove": { label: "Remove", signer: ACCOUNT, func: "", auth: [] }, "/rules": { account: ACCOUNT, rules: [rule(0, EVERYTHING, [passkey(toBase64Url(randomBytes(16)))])] } });
  // #then it's refused
  await assert.rejects(prepareRuleRemoval(OWNER, 2), /no longer signs for its account/);
});

test("a recovery key counts only on a rule of its own over the account itself", async () => {
  // #given the key on a rule for some other contract, then on the account's own
  const recovery = { account: ACCOUNT, secret: RECOVERY.secret() };
  answers({ "/rules": { account: ACCOUNT, rules: [rule(1, { kind: "call", contract: StrKey.encodeContract(randomBytes(32)) }, [recoveryKey])] } });
  const elsewhere = await holdsRecoveryKey(recovery);
  mock.restoreAll();
  answers({ "/rules": { account: ACCOUNT, rules: [rule(1, ITSELF, [recoveryKey])] } });
  // #then only the second holds it
  assert.deepEqual([elsewhere, await holdsRecoveryKey(recovery)], [false, true]);
});

test("a key that isn't the account's recovery key is refused", async () => {
  // #given an account with another recovery key
  answers({ "/rules": { account: ACCOUNT, rules: [rule(1, ITSELF, [recoveryKey])] } });
  // #then pasting this one is refused
  await assert.rejects(checkRecoveryKey({ account: ACCOUNT, secret: Keypair.random().secret() }), /doesn't sign for this account/);
});

test("an account Veltrin's relay didn't make can't be recovered here, since nothing shows how it began", async () => {
  // #given the right key, and an API with no record of the account's birth
  answers({ "/rules": { account: ACCOUNT, rules: [rule(1, ITSELF, [recoveryKey])] } });
  // #then it's refused
  await assert.rejects(checkRecoveryKey({ account: ACCOUNT, secret: RECOVERY.secret() }), /Veltrin can't check how it began/);
});

test("a call the relay saw land needs no second look", async () => {
  // #given a relay that waited for the ledger
  answers({ "/relay": { success: true, data: { hash: HASH, status: "SUCCESS", ledger: 7 } } });
  // #then the call is confirmed with its ledger
  assert.deepEqual(await relay("", []), { hash: HASH, ledger: 7, confirmed: true });
});

test("the stand-in entry for the picked rule's removal is one the real check accepts", () => {
  // #given the entry these tests build for removing rule 2
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(entryFor(removal(2)), "base64");
  // #then only another rule's removal is what gets refused above
  assert.equal(askedProblem(entry, [askedRuleRemoval(ACCOUNT, 2, 0)]), null);
});
