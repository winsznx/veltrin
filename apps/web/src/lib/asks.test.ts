import assert from "node:assert/strict";
import { test } from "node:test";
import { STELLAR } from "../../../../packages/chains/src/network.ts";
import { askOf, chosenPayOut, quotedCall, ruleRemovalAsk } from "./asks.ts";

const VAULT = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";
const RECIPIENT = "0x9d14a2e4c1b6f0f3a4e5d6c7b8a9f0e1d2c3b4a5";

test("an XLM deposit the form sends is asked for as that many stroops of the XLM contract", () => {
  // #when the form's request for 12.5 XLM is read
  const ask = askOf(VAULT, { action: "deposit", asset: "XLM", amount: "12.5" });

  // #then it's the vault's deposit of 125,000,000 stroops of XLM
  assert.deepEqual(ask, { kind: "vault", vault: VAULT, action: { kind: "deposit", asset: STELLAR.xlm, amount: 125_000_000n } });
});

test("a quote paid from cash and credit becomes the borrow and pay out call the API builds", () => {
  // #given a quote burning 5.0012 USDC to Base, and a plan borrowing 2 USDC
  const quote = { burn: "5.0012000", maxFee: "0.0012000", destinationChain: "base-sepolia", recipient: RECIPIENT };

  // #when its call is read
  const call = quotedCall(quote, { borrowed: "2.0000000", sold: null });

  // #then it borrows and pays out on Base's CCTP domain
  assert.deepEqual(call, { method: "borrow_and_pay_out", borrow: 20_000_000n, sale: null, payout: { amount: 50_012_000n, maxFee: 12_000n, domain: 6, recipient: RECIPIENT } });
});

test("a quote to a chain Veltrin doesn't pay to is refused", () => {
  // #given a quote naming some other chain
  const quote = { burn: "1", maxFee: "0", destinationChain: "made-up-chain", recipient: RECIPIENT };

  // #then reading its call throws
  assert.throws(() => quotedCall(quote, { borrowed: "0", sold: null }), /doesn't pay to made-up-chain/);
});

test("a scheduled payment's form starts its rule at UTC midnight of its first day, in Stellar units", () => {
  // #when a weekly 25 USDC payment from 1 Jan 2027 is read
  const chosen = chosenPayOut({ destination: "base-sepolia", recipient: ` ${RECIPIENT} `, amount: "25", everyDays: 7, startsOn: "2027-01-01" });

  // #then it's 250,000,000 units each week from 1 Jan 2027 00:00 UTC
  assert.deepEqual(chosen, { recipient: RECIPIENT, domain: 6, amount: 250_000_000n, everyDays: 7, startsAt: 1_798_761_600 });
});

test("removing a rule the chain hasn't given an id is refused", () => {
  // #then asking to remove it throws
  assert.throws(() => ruleRemovalAsk(null), /isn't on your account yet/);
});
