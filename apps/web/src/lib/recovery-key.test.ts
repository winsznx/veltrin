import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { readRecoveryText, recoveryText } from "./recovery-key.ts";

const ACCOUNT = "CCDXJGOZXN4YICSVGAFVZO6W2NIXL3PCPN62BTOFBVSBLFEU6TT2GD5Z";
const OTHER = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";

test("the saved text reads back as the account and key it was made from", () => {
  // #given the text saved for an account's recovery key
  const key = { account: ACCOUNT, secret: Keypair.random().secret() };

  // #then reading it gives the same account and key
  assert.deepEqual(readRecoveryText(recoveryText(key)), key);
});

test("a key pasted with its account in any surrounding words still reads", () => {
  // #given the address and key pasted from a notes app, with other words around them
  const secret = Keypair.random().secret();

  // #then both are found
  assert.deepEqual(readRecoveryText(`my veltrin stuff\n${ACCOUNT}\nkey is ${secret} thanks`), { account: ACCOUNT, secret });
});

test("text without the account asks for the whole saved text", () => {
  // #given only the key
  const text = Keypair.random().secret();

  // #then the account is asked for
  assert.match(String(readRecoveryText(text)), /address, which starts with C/);
});

test("text without the key asks for the whole saved text", () => {
  // #given only the account
  // #then the key is asked for
  assert.match(String(readRecoveryText(ACCOUNT)), /recovery key, which starts with S/);
});

test("text with two accounts is refused rather than guessed", () => {
  // #given two accounts and one key
  const text = `${ACCOUNT} ${OTHER} ${Keypair.random().secret()}`;

  // #then neither is picked
  assert.match(String(readRecoveryText(text)), /more than one/);
});

test("a key with a bad checksum isn't taken for a recovery key", () => {
  // #given a key with its last character changed
  const secret = Keypair.random().secret();
  const broken = `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;

  // #then the key is asked for again
  assert.match(String(readRecoveryText(`${ACCOUNT} ${broken}`)), /recovery key, which starts with S/);
});
