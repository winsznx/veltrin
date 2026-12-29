import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { readRecoveryText, recoveryText } from "./recovery-key.ts";

const ACCOUNT = "CCDXJGOZXN4YICSVGAFVZO6W2NIXL3PCPN62BTOFBVSBLFEU6TT2GD5Z";
const OTHER = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";
const WHOLE_KEY = "A whole one is 56 characters: an S, then 55 capital letters and digits from 2 to 7.";

function savedWithKey(secret: string): string {
  return `Veltrin recovery key\nAccount: ${ACCOUNT}\nRecovery key: ${secret}\n\nAnyone with this key can change who signs for the account.`;
}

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

test("a key that wrapped onto a second line still reads", () => {
  // #given saved text whose key was broken across two lines by the app it was kept in
  const secret = Keypair.random().secret();
  const text = savedWithKey(`${secret.slice(0, 30)}\n${secret.slice(30)}`);

  // #then the two lines are read as one key
  assert.deepEqual(readRecoveryText(text), { account: ACCOUNT, secret });
});

test("a key in lower case still reads", () => {
  // #given saved text whose key was lowercased on the way
  const secret = Keypair.random().secret();

  // #then the key is read as the capitals it stands for
  assert.deepEqual(readRecoveryText(savedWithKey(secret.toLowerCase())), { account: ACCOUNT, secret });
});

test("a key with a full stop after it still reads", () => {
  // #given a key that ends a sentence
  const secret = Keypair.random().secret();

  // #then the full stop is left off
  assert.deepEqual(readRecoveryText(`${ACCOUNT}\nmy key is ${secret}.`), { account: ACCOUNT, secret });
});

test("a cut-off key says how long it is and what a whole one looks like", () => {
  // #given saved text whose key lost its last 16 characters
  const text = savedWithKey(Keypair.random().secret().slice(0, 40));

  // #then the length is named against a whole key's
  assert.equal(readRecoveryText(text), `The recovery key you pasted is 40 characters long, so part of it was cut off. ${WHOLE_KEY}`);
});

test("a cut-off key with no label around it is still named", () => {
  // #given the account and the start of a key, pasted on their own
  const text = `${ACCOUNT}\n${Keypair.random().secret().slice(0, 33)}`;

  // #then the key's length is named
  assert.match(String(readRecoveryText(text)), /^The recovery key you pasted is 33 characters long/);
});

test("a cut-off account says what a whole account address looks like", () => {
  // #given saved text whose account lost its last 4 characters
  const text = `Account: ${ACCOUNT.slice(0, 52)}\nRecovery key: ${Keypair.random().secret()}`;

  // #then the account's length and shape are named
  assert.equal(
    readRecoveryText(text),
    "The account address you pasted is 52 characters long, so part of it was cut off. A whole one is 56 characters: a C, then 55 capital letters and digits from 2 to 7.",
  );
});

test("a shortened account copied from the app's header is named as shortened", () => {
  // #given the account as the header shows it, with its middle left out
  const text = `Account: ${ACCOUNT.slice(0, 4)}…${ACCOUNT.slice(-4)}\nRecovery key: ${Keypair.random().secret()}`;

  // #then the "…" is named as the problem
  assert.match(String(readRecoveryText(text)), /^The account address you pasted has "…" in it, so it was shortened when it was copied\./);
});

test("a key with a 0 typed for an O names the character and its lookalike", () => {
  // #given a key with a zero where a letter stands
  const secret = Keypair.random().secret();
  const text = savedWithKey(`${secret.slice(0, 20)}0${secret.slice(21)}`);

  // #then the zero is named, with the letter it's likely standing in for
  assert.match(String(readRecoveryText(text)), /has "0" in it, which a recovery key never has\..* look for 0 in place of O\.$/);
});

test("a key with more than 56 characters says something else was pasted with it", () => {
  // #given a key with two extra characters run onto its end
  const text = savedWithKey(`${Keypair.random().secret()}AB`);

  // #then the extra length is named
  assert.equal(readRecoveryText(text), `The recovery key you pasted is 58 characters long, so something else was pasted with it. ${WHOLE_KEY}`);
});

test("an account pasted where the key goes says what a key starts with", () => {
  // #given the account under both labels
  const text = `Account: ${ACCOUNT}\nRecovery key: ${ACCOUNT}`;

  // #then the wrong first letter is named
  assert.equal(readRecoveryText(text), `The recovery key you pasted starts with C, and a recovery key starts with S. ${WHOLE_KEY}`);
});

test("a key with a bad checksum is named as having a wrong character", () => {
  // #given a key with its last character changed
  const secret = Keypair.random().secret();
  const broken = `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;

  // #then it's taken as the right length with a character wrong
  assert.match(String(readRecoveryText(`${ACCOUNT} ${broken}`)), /^The recovery key you pasted is the right length, but at least one character in it is wrong\./);
});

test("text without the account asks for the whole saved text", () => {
  // #given only the key
  const text = Keypair.random().secret();

  // #then the account is asked for
  assert.match(String(readRecoveryText(text)), /account address, which starts with C and is 56 characters long/);
});

test("text without the key asks for the whole saved text", () => {
  // #given only the account
  // #then the key is asked for
  assert.match(String(readRecoveryText(ACCOUNT)), /recovery key, which starts with S and is 56 characters long/);
});

test("text with two accounts is refused rather than guessed", () => {
  // #given two accounts and one key
  const text = `${ACCOUNT} ${OTHER} ${Keypair.random().secret()}`;

  // #then neither is picked
  assert.match(String(readRecoveryText(text)), /more than one/);
});
