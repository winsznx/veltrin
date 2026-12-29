/**
 * Veltrin's vault policy on an OpenZeppelin smart account: the account's `add_context_rule` call that
 * installs a schedule, and the policy's own record of one. A schedule is one context rule scoped to
 * calls to the vault, whose one signer is the scheduler key, with the policy on it. The owner signs
 * the call. Removing the whole rule with `remove_context_rule` revokes it.
 */
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { VAULT_POLICY } from "./network.ts";
import { arg, type Call } from "./call.ts";
import { read } from "./stellar.ts";
import { evmRecipient } from "./vault.ts";

/** The account refuses a context rule's name over 20 characters. */
export const MAX_RULE_NAME = 20;
export const DAY_SECONDS = 86_400;

/** A key the account knows as `Signer::External(verifier, public key)`, such as an Ed25519 key through its verifier. */
export interface ExternalSigner {
  verifier: string;
  /** The raw 32-byte public key. */
  publicKey: Uint8Array;
}

export interface RepayLimits {
  vault: string;
  /** The most one repayment may ask for, in USDC's seven Stellar decimals. */
  maxAmount: bigint;
  periodSeconds: number;
  /** No repayment before this ledger timestamp, in seconds. */
  notBefore: number;
  scheduler: ExternalSigner;
}

export interface PayOutLimits extends RepayLimits {
  recipient: `0x${string}`;
  domain: number;
  /** The most CCTP fee one payment may allow, in USDC's seven Stellar decimals. */
  maxFee: bigint;
}

export const externalSignerArg = ({ verifier, publicKey }: ExternalSigner): xdr.ScVal =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(verifier).toScVal(), xdr.ScVal.scvBytes(publicKey)]);

const u64 = (value: number): xdr.ScVal => nativeToScVal(BigInt(value), { type: "u64" });

function addRule(wallet: string, name: string, scheduler: ExternalSigner, vault: string, schedule: xdr.ScVal): Call {
  if (name.length === 0 || name.length > MAX_RULE_NAME) throw new Error(`a rule's name must be 1 to ${MAX_RULE_NAME} characters`);
  return {
    contract: wallet,
    method: "add_context_rule",
    args: [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), arg.address(vault)]),
      xdr.ScVal.scvString(name),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([externalSignerArg(scheduler)]),
      xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: arg.address(VAULT_POLICY), val: schedule })]),
    ],
  };
}

/** The account's call that lets `limits.scheduler` repay the vault's debt from its cash, within the limits. */
export function addRepayRule(wallet: string, name: string, limits: RepayLimits): Call {
  const fields = arg.struct({
    vault: arg.address(limits.vault),
    max_amount: arg.i128(limits.maxAmount),
    period_seconds: u64(limits.periodSeconds),
    not_before: u64(limits.notBefore),
    scheduler: externalSignerArg(limits.scheduler),
  });
  return addRule(wallet, name, limits.scheduler, limits.vault, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Repay"), fields]));
}

/** The account's call that lets `limits.scheduler` pay out of the vault to one recipient on one chain, within the limits. */
export function addPayOutRule(wallet: string, name: string, limits: PayOutLimits): Call {
  const fields = arg.struct({
    vault: arg.address(limits.vault),
    recipient: arg.bytes(evmRecipient(limits.recipient)),
    domain: arg.u32(limits.domain),
    max_amount: arg.i128(limits.maxAmount),
    max_fee: arg.i128(limits.maxFee),
    period_seconds: u64(limits.periodSeconds),
    not_before: u64(limits.notBefore),
    scheduler: externalSignerArg(limits.scheduler),
  });
  return addRule(wallet, name, limits.scheduler, limits.vault, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("PayOut"), fields]));
}

export const removeRule = (wallet: string, ruleId: number): Call => ({ contract: wallet, method: "remove_context_rule", args: [arg.u32(ruleId)] });

/** The policy's record of one rule's schedule, as the chain holds it. */
export interface PolicySchedule {
  kind: "repay" | "pay_out";
  vault: string;
  maxAmount: bigint;
  periodSeconds: number;
  notBefore: number;
  scheduler: { verifier: string; publicKey: string };
  /** For a payment schedule only. The recipient as CCTP's 32 bytes, in hex. */
  payout: { recipient: string; domain: number; maxFee: bigint } | null;
  /** The ledger timestamp of the last call the policy let through, if any. */
  lastPaid: number | null;
}

interface RawLimits {
  vault: string;
  max_amount: bigint;
  period_seconds: bigint;
  not_before: bigint;
  scheduler: [string, string, Uint8Array];
  recipient?: Uint8Array;
  domain?: number;
  max_fee?: bigint;
}

/** Reads the policy's schedule for `wallet`'s rule `ruleId`, or null if the rule has none: it never had one, or it was removed. */
export async function policySchedule(reader: string, wallet: string, ruleId: number): Promise<PolicySchedule | null> {
  const state = await read<{ schedule: [string, RawLimits]; last_paid: bigint | null } | null>(reader, {
    contract: VAULT_POLICY,
    method: "schedule",
    args: [arg.address(wallet), arg.u32(ruleId)],
  });
  if (state === null) return null;
  const [kind, limits] = state.schedule;
  const [, verifier, publicKey] = limits.scheduler;
  return {
    kind: kind === "Repay" ? "repay" : "pay_out",
    vault: limits.vault,
    maxAmount: limits.max_amount,
    periodSeconds: Number(limits.period_seconds),
    notBefore: Number(limits.not_before),
    scheduler: { verifier, publicKey: Buffer.from(publicKey).toString("hex") },
    payout:
      kind === "PayOut" ? { recipient: Buffer.from(limits.recipient ?? []).toString("hex"), domain: Number(limits.domain), maxFee: limits.max_fee ?? 0n } : null,
    lastPaid: state.last_paid === null ? null : Number(state.last_paid),
  };
}

/** When the policy will next let a call through, by ledger timestamp in seconds. */
export const nextDue = ({ notBefore, lastPaid, periodSeconds }: Pick<PolicySchedule, "notBefore" | "lastPaid" | "periodSeconds">): number =>
  lastPaid === null ? notBefore : Math.max(notBefore, lastPaid + periodSeconds);
