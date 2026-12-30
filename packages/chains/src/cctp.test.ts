import assert from "node:assert/strict";
import { test } from "node:test";
import { concatHex, numberToHex, padHex } from "viem";
import { CIRCLE_FORWARD_HOOK, contractBytes, decodeMessage, evmBytes, forwarderHook, hookRecipient } from "./cctp.ts";
import { STELLAR } from "./network.ts";

const u32 = (value: number) => numberToHex(value, { size: 4 });
const word = (value: bigint) => numberToHex(value, { size: 32 });
const recipient = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";

const message = concatHex([
  u32(1), u32(27), u32(6), word(77n), word(1n), word(2n), word(0n), u32(2000), u32(2000),
  u32(1), word(3n), padHex(recipient, { size: 32 }), word(1_000_000n), word(4n), word(60_000n), word(52_636n), word(0n),
  "0xabcd",
]);

test("reads every field the settlement checks depend on", () => {
  const decoded = decodeMessage(message);
  assert.equal(decoded.sourceDomain, 27);
  assert.equal(decoded.destinationDomain, 6);
  assert.equal(BigInt(decoded.nonce), 77n);
  assert.equal(decoded.mintRecipient, evmBytes(recipient));
  assert.equal(decoded.amount, 1_000_000n);
  assert.equal(BigInt(decoded.sender), 4n);
  assert.equal(decoded.feeExecuted, 52_636n);
  assert.equal(decoded.finalityExecuted, 2000);
  assert.equal(decoded.hookData, "0xabcd");
});

test("rejects a truncated message", () => {
  assert.throws(() => decodeMessage("0x0000"), /too short/);
});

test("encodes the forwarder hook as length-prefixed strkey text", () => {
  const hook = forwarderHook(STELLAR.forwarder);
  assert.equal(hook.slice(2, 58), "0".repeat(56));
  assert.equal(Number(`0x${hook.slice(58, 66)}`), 56);
  assert.equal(Buffer.from(hook.slice(66), "hex").toString(), STELLAR.forwarder);
  assert.throws(() => forwarderHook("not an address"), /unsupported/);
});

test("contract addresses become their raw 32 bytes", () => {
  assert.equal(contractBytes(STELLAR.forwarder).length, 66);
});

test("the address a forwarder hook names reads back out of it", () => {
  assert.equal(hookRecipient(forwarderHook(STELLAR.forwarder)), STELLAR.forwarder);
});

test("bytes that aren't a forwarder hook name nobody", () => {
  // #given no hook, Circle's own forwarding hook, and a hook with a byte added
  const others = ["0x", CIRCLE_FORWARD_HOOK, `${forwarderHook(STELLAR.forwarder)}00`] as const;

  // #then none reads as an address
  assert.deepEqual(others.map(hookRecipient), [undefined, undefined, undefined]);
});
