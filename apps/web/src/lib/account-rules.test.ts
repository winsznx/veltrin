import assert from "node:assert/strict";
import { test } from "node:test";
import { coverOf, passkeysOf, signersOf } from "./account-rules.ts";
import type { AccountRule } from "./api.ts";

const ACCOUNT = "CDACCOUNT";
const VAULT = "CDVAULT";
const rule = (context: AccountRule["context"], signers: unknown[] = []): AccountRule => ({ context, signers }) as AccountRule;
const PASSKEY = { kind: "passkey", credentialId: "one" };
const KEY = { kind: "ed25519", publicKey: "GDWBXQ7DVCSRNUTFG647JPTO4UI3U6GQR3KP4G4ZQES2J6SJZH2OZDYU" };

test("a rule says whether it covers everything, the account or the vault", () => {
  // #given one rule of each kind
  const contexts: AccountRule["context"][] = [{ kind: "default" }, { kind: "call", contract: ACCOUNT }, { kind: "call", contract: VAULT }, { kind: "other" }];
  // #then each is told apart
  assert.deepEqual(contexts.map((context) => coverOf(rule(context), ACCOUNT, VAULT)), ["Anything the account does", "Changes to the account itself", "Calls to your vault", "Something this app doesn't read"]);
});

test("passkeys are counted and keys are named", () => {
  // #given two passkeys and a key, then a signer the app can't read
  // #then the second isn't shown as nobody
  assert.deepEqual([signersOf(rule({ kind: "default" }, [PASSKEY, PASSKEY, KEY])).startsWith("2 passkeys, key G"), signersOf(rule({ kind: "default" }))], [true, "Another signer"]);
});

test("a passkey on a narrower rule doesn't count as signing for everything", () => {
  // #given the same passkey on the default rule and on one for the vault
  // #then only the first lists it
  assert.deepEqual([passkeysOf(rule({ kind: "default" }, [PASSKEY, KEY])), passkeysOf(rule({ kind: "call", contract: VAULT }, [PASSKEY]))], [["one"], []]);
});
