import assert from "node:assert/strict";
import { test } from "node:test";
import { TransactionReceiptNotFoundError, type Hex } from "viem";
import { findReceipt, gasCurrency, type ReceiptReader } from "./evm.ts";
import { EVM_CHAINS } from "./registry.ts";

test("a wallet adding a chain is told the gas token that chain really uses", () => {
  // #given every chain in the registry
  // #when each is asked what its gas is paid in
  const symbols = Object.fromEntries(Object.values(EVM_CHAINS).map((chain) => [chain.key, gasCurrency(chain).symbol]));

  // #then the Sepolias pay in ETH and Polygon PoS Amoy in POL
  assert.deepEqual(symbols, { "base-sepolia": "ETH", "ethereum-sepolia": "ETH", "arbitrum-sepolia": "ETH", "polygon-amoy": "POL" });
});

/** A chain's RPC that holds the receipts named, and answers anything else as if it never was. */
const holding = (...hashes: Hex[]): ReceiptReader<Hex> => ({
  getTransactionReceipt: async ({ hash }) => {
    if (!hashes.includes(hash)) throw new TransactionReceiptNotFoundError({ hash });
    return hash;
  },
});

test("a receipt the first RPC has forgotten is found on the backup", async () => {
  // #given a first RPC that pruned the transaction and a backup that kept it
  // #then it's found
  assert.equal(await findReceipt("0x01", [holding(), holding("0x01")]), "0x01");
});

test("a transaction neither RPC has is not found, rather than failing", async () => {
  assert.equal(await findReceipt("0x01", [holding(), holding()]), undefined);
});

test("every chain's backup RPC is another provider's", () => {
  const provider = (url: string) => new URL(url).hostname.split(".").slice(-2).join(".");
  for (const { rpcUrl, backupRpcUrl } of Object.values(EVM_CHAINS)) assert.notEqual(provider(rpcUrl), provider(backupRpcUrl));
});
