/**
 * What the person asked to sign, held against each auth entry before a passkey or recovery key signs
 * it. The API builds a call and the entries it needs, but a key signs only an entry whose root
 * invocation is the contract, method and arguments the page built itself, with the same builders,
 * from what the person chose. Nested invocations aren't held against anything: each is a call the
 * root's own code makes, and the root is the owner's vault or the account itself.
 */
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { addRepayRule, addPayOutRule, DAY_SECONDS, removeRule, type ExternalSigner, type RepayLimits } from "./policy.ts";
import { invoiceKey, vaultsOf } from "./addresses.ts";
import { hexOf, type Call } from "./call.ts";
import { ED25519_VERIFIER } from "./network.ts";
import { deployVaultOperation, ownerCall, type OwnerAction } from "./owner.ts";
import { paymentCall, type VaultCall } from "./vault.ts";

export type Asked =
  /** Exactly this call. */
  | { kind: "call"; call: Call }
  /** Exactly this contract deployment. */
  | { kind: "deploy"; deploy: xdr.CreateContractArgsV2 }
  /**
   * A call on `contract` whose arguments carry parts Veltrin picks. `rebuild` checks the parts the
   * person chose in the entry's own arguments and returns the call they should make, or why not.
   */
  | { kind: "rebuilt"; contract: string; method: string; rebuild: (args: xdr.ScVal[]) => Call | string }
  /** Nothing can match: the page found a reason not to sign before looking at any entry. */
  | { kind: "refused"; problem: string };

const short = (address: string): string => `${address.slice(0, 4)}…${address.slice(-4)}`;

const contractFunction = ({ contract, method, args = [] }: Call): xdr.SorobanAuthorizedFunction =>
  xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
    new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args }),
  );

function describe(fn: xdr.SorobanAuthorizedFunction): string {
  if (fn.type === "sorobanAuthorizedFunctionTypeContractFn") return `${fn.contractFn.functionName.toString()} on ${short(Address.fromScAddress(fn.contractFn.contractAddress).toString())}`;
  return "a contract deployment";
}

/** The function `asked` expects, or why this entry's can't be it. */
function expected(fn: xdr.SorobanAuthorizedFunction, asked: Asked): xdr.SorobanAuthorizedFunction | string {
  switch (asked.kind) {
    case "call":
      return contractFunction(asked.call);
    case "deploy":
      return xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(asked.deploy);
    case "refused":
      return asked.problem;
    case "rebuilt": {
      if (fn.type !== "sorobanAuthorizedFunctionTypeContractFn") return `it asks for ${describe(fn)}`;
      const { contractAddress, functionName, args } = fn.contractFn;
      if (Address.fromScAddress(contractAddress).toString() !== asked.contract || functionName.toString() !== asked.method) return `it asks for ${describe(fn)}`;
      let rebuilt: Call | string;
      try {
        rebuilt = asked.rebuild(args);
      } catch {
        return `the arguments of ${describe(fn)} aren't the shape Veltrin builds`;
      }
      return typeof rebuilt === "string" ? rebuilt : contractFunction(rebuilt);
    }
  }
}

/**
 * Why `entry` isn't one of the calls the person asked for, or null if it is. Its root invocation must
 * equal, byte for byte, the function the page built for one of them.
 */
export function askedProblem(entry: xdr.SorobanAuthorizationEntry, asked: readonly Asked[]): string | null {
  const fn = entry.rootInvocation.function;
  const actual = fn.toXdr("base64");
  let problem = `it asks for ${describe(fn)}, which isn't what you asked for`;
  for (const ask of asked) {
    const want = expected(fn, ask);
    if (typeof want !== "string" && want.toXdr("base64") === actual) return null;
    if (typeof want === "string") problem = want;
  }
  return problem;
}

/** The deployment an operation from `deployVaultOperation` makes. */
export function deploymentOf(operation: xdr.Operation): xdr.CreateContractArgsV2 {
  const { body } = operation;
  if (body.type !== "invokeHostFunction" || body.invokeHostFunctionOp.hostFunction.type !== "hostFunctionTypeCreateContractV2")
    throw new Error("that operation doesn't deploy a contract");
  return body.invokeHostFunctionOp.hostFunction.createContractV2;
}

const notTheirs = (owner: string, vault: string): Asked => ({ kind: "refused", problem: `vault ${short(vault)} isn't one of ${short(owner)}'s vaults` });

/** The owner's vault call, only on a vault at one of the addresses the owner's account maps to. */
export function askedVaultCall(owner: string, vault: string, action: OwnerAction): Asked {
  return vaultsOf(owner).includes(vault) ? { kind: "call", call: ownerCall(owner, vault, action) } : notTheirs(owner, vault);
}

/** Exactly `call` on the owner's vault, such as a quoted payment, only on one of the owner's vault addresses. */
export function askedOnVault(owner: string, call: Call): Asked {
  return vaultsOf(owner).includes(call.contract) ? { kind: "call", call } : notTheirs(owner, call.contract);
}

/** Removing one rule from the account, never the rule `signingRule` the passkey asked to sign is on, which would lock it out. */
export function askedRuleRemoval(wallet: string, ruleId: number, signingRule: number): Asked {
  if (ruleId === signingRule) return { kind: "refused", problem: "it would remove the rule your passkey signs under" };
  return { kind: "call", call: removeRule(wallet, ruleId) };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array);
const asBigInt = (value: unknown): bigint => (typeof value === "bigint" ? value : typeof value === "number" ? BigInt(value) : fail("a number"));
const asText = (value: unknown): string => (typeof value === "string" ? value : fail("text"));
const asBytes = (value: unknown): Uint8Array => (value instanceof Uint8Array ? value : fail("bytes"));

function fail(what: string): never {
  throw new Error(`expected ${what}`);
}

interface ReadRule {
  name: string;
  kind: "Repay" | "PayOut";
  fields: Record<string, unknown>;
  limits: RepayLimits;
}

function signerOf(value: unknown): ExternalSigner {
  if (!Array.isArray(value) || value.length !== 3 || value[0] !== "External") fail("an external signer");
  return { verifier: asText(value[1]), publicKey: asBytes(value[2]) };
}

/** The name and vault policy limits of an `add_context_rule` call, as its arguments carry them. */
function readRule(args: xdr.ScVal[]): ReadRule {
  const [, name, , , policies] = args.map((value) => scValToNative(value));
  if (!isRecord(policies)) fail("a policy map");
  const [schedule, ...others] = Object.values(policies);
  if (others.length > 0 || !Array.isArray(schedule) || schedule.length !== 2) fail("one vault policy");
  const [kind, fields] = schedule;
  if ((kind !== "Repay" && kind !== "PayOut") || !isRecord(fields)) fail("a Repay or PayOut schedule");
  const limits: RepayLimits = {
    vault: asText(fields.vault),
    maxAmount: asBigInt(fields.max_amount),
    periodSeconds: Number(asBigInt(fields.period_seconds)),
    notBefore: Number(asBigInt(fields.not_before)),
    scheduler: signerOf(fields.scheduler),
  };
  return { name: asText(name), kind, fields, limits };
}

const schedulerProblem = ({ scheduler }: RepayLimits): string | null =>
  scheduler.verifier === ED25519_VERIFIER && scheduler.publicKey.length === 32 ? null : "its scheduler isn't an Ed25519 key";

/** The rule that lets Veltrin's scheduler repay `vault`'s debt, up to `cap` a day, as the person set it. */
export function askedRepayRule(wallet: string, vault: string, cap: bigint): Asked {
  if (!vaultsOf(wallet).includes(vault)) return notTheirs(wallet, vault);
  return {
    kind: "rebuilt",
    contract: wallet,
    method: "add_context_rule",
    rebuild: (args) => {
      const rule = readRule(args);
      if (rule.kind !== "Repay") return "it adds a payout rule, not automatic repayment";
      if (rule.limits.vault !== vault) return `its rule is for vault ${short(rule.limits.vault)}`;
      if (rule.limits.maxAmount !== cap) return "its daily cap isn't the one you set";
      if (rule.limits.periodSeconds !== DAY_SECONDS) return "its cap isn't per day";
      return schedulerProblem(rule.limits) ?? addRepayRule(wallet, rule.name, rule.limits);
    },
  };
}

/** How much sooner than the chosen period a schedule's rule may let the next run go, so one paid a little late doesn't push back the rest. */
const PERIOD_SLACK_SECONDS = 3600;

/** What the person chose for a scheduled payment's rule. Amounts in Stellar units. */
export interface ChosenPayOut {
  recipient: `0x${string}`;
  domain: number;
  /** What the recipient gets each time. */
  amount: bigint;
  /** The most each run may let Circle keep. */
  mostFee: bigint;
  everyDays: number;
  /** The first day, as UTC midnight in seconds. */
  startsAt: number;
}

/** The rule that lets Veltrin's scheduler pay `chosen` out of `vault`, and nothing beyond it. */
export function askedPayOutRule(wallet: string, vault: string, chosen: ChosenPayOut): Asked {
  if (!vaultsOf(wallet).includes(vault)) return notTheirs(wallet, vault);
  return {
    kind: "rebuilt",
    contract: wallet,
    method: "add_context_rule",
    rebuild: (args) => {
      const rule = readRule(args);
      if (rule.kind !== "PayOut") return "it adds automatic repayment, not a payout rule";
      const { limits, fields } = rule;
      const recipient = hexOf(asBytes(fields.recipient));
      const maxFee = asBigInt(fields.max_fee);
      const period = chosen.everyDays * DAY_SECONDS;
      if (limits.vault !== vault) return `its rule is for vault ${short(limits.vault)}`;
      if (recipient !== chosen.recipient.slice(2).toLowerCase().padStart(64, "0")) return "it pays someone other than the recipient you chose";
      if (Number(fields.domain) !== chosen.domain) return "it pays to another chain";
      if (maxFee < 0n || limits.maxAmount - maxFee !== chosen.amount) return "the amount it lets each payment send isn't the amount you chose";
      if (maxFee > chosen.mostFee) return "it lets each payment pay Circle more than the most you set";
      if (limits.periodSeconds > period || limits.periodSeconds < period - PERIOD_SLACK_SECONDS) return "it pays on another period than the one you chose";
      if (limits.notBefore !== chosen.startsAt) return "it starts on another day";
      return (
        schedulerProblem(limits) ??
        addPayOutRule(wallet, rule.name, { ...limits, recipient: chosen.recipient, domain: chosen.domain, maxFee })
      );
    },
  };
}

/**
 * A call the person asked for, in the terms they chose it in. The page passes these as plain data,
 * and `askedOf` builds the exact call each one is for a given account, with the API's own builders.
 */
export type Ask =
  | { kind: "vault"; vault: string; action: OwnerAction }
  | { kind: "open_invoice"; vault: string; invoice: string }
  | { kind: "deploy_vault" }
  | { kind: "payment"; vault: string; call: VaultCall }
  | { kind: "repay_rule"; vault: string; cap: bigint }
  | { kind: "payout_rule"; vault: string; chosen: ChosenPayOut }
  | { kind: "remove_rule"; ruleId: number };

/** The exact call each ask is for `owner`, whose passkey signs under the account's rule `signingRule`. */
export function askedOf(owner: string, ask: Ask, signingRule: number): Asked {
  switch (ask.kind) {
    case "vault":
      return askedVaultCall(owner, ask.vault, ask.action);
    case "open_invoice":
      return askedVaultCall(owner, ask.vault, { kind: "open_collection", invoice: invoiceKey(ask.invoice) });
    case "deploy_vault":
      return { kind: "deploy", deploy: deploymentOf(deployVaultOperation(owner)) };
    case "payment":
      return askedOnVault(owner, paymentCall(ask.vault, ask.call));
    case "repay_rule":
      return askedRepayRule(owner, ask.vault, ask.cap);
    case "payout_rule":
      return askedPayOutRule(owner, ask.vault, ask.chosen);
    case "remove_rule":
      return askedRuleRemoval(owner, ask.ruleId, signingRule);
  }
}
