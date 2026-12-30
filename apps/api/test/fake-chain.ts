import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import type { OwnerAction } from "@veltrin/chains/owner";
import type { BurnReading } from "@veltrin/chains/payment";
import { Unconfirmed } from "@veltrin/chains/stellar";
import { POOL, POSITIONS, USDC } from "@veltrin/domain/testing";
import type { InvoiceChain } from "../src/invoices.ts";
import { RequestError } from "../src/payments.ts";
import type { VaultChain } from "../src/vaults.ts";

export const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
export const OWNER = Keypair.random().publicKey();
export const NOW = Date.parse("2026-12-24T12:00:00Z");

export interface FakeChain {
  chain: VaultChain & InvoiceChain;
  built: OwnerAction[];
  sent: string[];
  open: Set<string>;
  /** USDC each address holds, in Stellar units. Any other holds none. */
  held: Map<string, bigint>;
  burns: Map<string, BurnReading>;
  state: { unconfirmed: boolean; deployed: boolean; fastAllowance: bigint | null };
}

/** Stands in for the chains. A signed envelope is `signer:hash`, so a test can forge one. */
export function fakeChain(): FakeChain {
  const built: OwnerAction[] = [];
  const burns = new Map<string, BurnReading>();
  const sent: string[] = [];
  const open = new Set<string>();
  const held = new Map<string, bigint>();
  const state = { unconfirmed: false, deployed: false, fastAllowance: null as bigint | null };
  const chain: VaultChain & InvoiceChain = {
    readHoldings: async () => ({
      owner: OWNER,
      situation: { pool: POOL, positions: POSITIONS, usdc: USDC, cash: 6_000_000n },
      prices: { checkedAt: NOW / 1000, ok: true, blockers: [], assets: [] },
      liquidating: false,
    }),
    ownerOf: async () => OWNER,
    readVaultState: async () => ({ reserve: 2_000_000n, paused: false, rule: { repayBps: 5000, reserveBps: 2000, maxRepay: 100_000_000n } }),
    buildOwnerCall: async (_owner, _vault, action) => {
      built.push(action);
      return { transaction: `unsigned:${action.kind}`, hash: randomUUID() };
    },
    buildDeploy: async () => ({ transaction: "unsigned:deploy", hash: randomUUID() }),
    buildOwnerCallForSigners: async (_owner, _vault, action) => {
      built.push(action);
      return { func: `func:${action.kind}`, auth: [`auth:${action.kind}`] };
    },
    buildDeployForSigners: async (owner) => ({ func: `func:deploy:${owner}`, auth: [`auth:deploy:${owner}`] }),
    hashOf: (transaction) => transaction.split(":")[1] ?? null,
    verify: (transaction, hash, signer) => {
      const [by, signedHash] = transaction.split(":");
      if (signedHash !== hash) return "the transaction differs from the one that was reviewed";
      return by === signer ? null : "the vault's owner did not sign it";
    },
    sendAndWait: async (transaction) => {
      if (state.unconfirmed) throw new Unconfirmed("unresolved");
      sent.push(transaction);
      return { hash: transaction.split(":")[1]!, status: "SUCCESS", ledger: 7, result: null };
    },
    exists: async (contract) => open.has(contract) || state.deployed,
    usdcHeld: async (address) => held.get(address) ?? 0n,
    paymentCalls: async (source, amount) => ({
      burn: amount + 2_600n,
      maxFee: 2_600n,
      calls: [
        { to: source.usdc, data: "0x01" },
        { to: source.messenger, data: "0x02" },
      ],
    }),
    fastAllowance: async () => state.fastAllowance,
    readBurn: async (_source, tx) => burns.get(tx) ?? { status: "pending" },
  };
  return { chain, built, sent, open, held, burns, state };
}

/** The status and message of the RequestError a call is expected to throw. */
export async function refusal(promise: Promise<unknown> | (() => unknown)): Promise<[number, string]> {
  const caught = await (typeof promise === "function" ? Promise.resolve().then(promise) : promise).then(
    () => assert.fail("expected a refusal"),
    (error: unknown) => error,
  );
  assert.ok(caught instanceof RequestError, String(caught));
  return [caught.status, caught.message];
}
