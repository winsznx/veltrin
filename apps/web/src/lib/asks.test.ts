import assert from "node:assert/strict";
import { test } from "node:test";
import { STELLAR } from "../../../../packages/chains/src/network.ts";
import { askOf, chosenPayOut, paymentAsk, quotedCall, ruleRemovalAsk } from "./asks.ts";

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

const TYPED = { recipient: RECIPIENT, amount: "5", destination: "base-sepolia" };
const QUOTE = { burn: "5.0526000", maxFee: "0.0526000", destinationChain: "base-sepolia", recipient: RECIPIENT };
const CASH = { kind: "cash" as const, borrowed: "0", sold: null };

test("a quote for what was typed is signed for, whatever case its address is in", () => {
  // #given a quote whose address differs from the typed one only in its capitals
  const quote = { ...QUOTE, recipient: `0x${RECIPIENT.slice(2).toUpperCase()}` };

  // #then the ask is the quoted payment
  assert.deepEqual(paymentAsk(VAULT, TYPED, quote, CASH), { kind: "payment", vault: VAULT, call: quotedCall(quote, CASH) });
});

for (const [what, quote, plan, problem] of [
  ["another address that looks alike when shortened", { ...QUOTE, recipient: "0x9d14000000000000000000000000000000004a5" .padEnd(42, "0") }, CASH, /pays another address/],
  ["another amount", { ...QUOTE, burn: "50.0526000" }, CASH, /pays another amount/],
  ["another chain", { ...QUOTE, destinationChain: "arbitrum-sepolia" }, CASH, /on another chain/],
  ["a fee over 1 USDC", { ...QUOTE, burn: "1000005", maxFee: "1000000" }, CASH, /fee over 1 USDC/],
  ["a loan under a plan that pays from cash", QUOTE, { ...CASH, borrowed: "40" }, /borrows more/],
  ["a loan bigger than the payment", QUOTE, { ...CASH, kind: "credit" as const, borrowed: "40" }, /borrows more/],
  ["a sale under a plan that pays from cash", QUOTE, { ...CASH, sold: { asset: STELLAR.xlm, symbol: "XLM", amount: "2000", expected: "200", minimum: "1" } }, /sells what you hold/],
] as const)
  test(`a quote with ${what} is never signed for`, () => {
    // #then asking for it throws, naming the difference
    assert.throws(() => paymentAsk(VAULT, TYPED, quote, plan), problem);
  });

test("a quote to a chain Veltrin doesn't pay to is refused", () => {
  // #given a quote naming some other chain
  const quote = { burn: "1", maxFee: "0", destinationChain: "made-up-chain", recipient: RECIPIENT };

  // #then reading its call throws
  assert.throws(() => quotedCall(quote, { borrowed: "0", sold: null }), /doesn't pay to made-up-chain/);
});

test("a scheduled payment's form starts its rule at UTC midnight of its first day, in Stellar units", () => {
  // #when a weekly 25 USDC payment from 1 Jan 2027 is read
  const chosen = chosenPayOut({ destination: "base-sepolia", recipient: ` ${RECIPIENT} `, amount: "25", feeCap: "0.50", everyDays: 7, startsOn: "2027-01-01" });

  // #then it's 250,000,000 units each week from 1 Jan 2027 00:00 UTC
  assert.deepEqual(chosen, { recipient: RECIPIENT, domain: 6, amount: 250_000_000n, mostFee: 5_000_000n, everyDays: 7, startsAt: 1_798_761_600 });
});

test("removing a rule the chain hasn't given an id is refused", () => {
  // #then asking to remove it throws
  assert.throws(() => ruleRemovalAsk(null), /isn't on your account yet/);
});
