import assert from "node:assert/strict";
import { test } from "node:test";
import { evmTx, recordedTx } from "./evidence.ts";

test("a recorded hash opens on the explorer of the network it's from", () => {
  // #given an EVM hash and a Stellar one
  // #then each has its own explorer
  assert.deepEqual([recordedTx("0xab").url, recordedTx("cd").url], ["https://sepolia.basescan.org/tx/0xab", "https://stellar.expert/explorer/testnet/tx/cd"]);
});

test("a hash on another EVM chain isn't sent to Base's explorer", () => {
  // #then Arbitrum's opens
  assert.match(evmTx("Arbitrum Sepolia", "0xab").url, /arbiscan/);
});
