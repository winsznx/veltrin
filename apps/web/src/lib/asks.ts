/**
 * What the person asked for, beside each request the page sends the API to build it. A passkey or
 * recovery key signs an entry only once it matches one of these, so the asks come from the same
 * values the page sends, never from the API's answer.
 */
import type { Ask, ChosenPayOut } from "../../../../packages/chains/src/asked.ts";
import { STELLAR } from "../../../../packages/chains/src/network.ts";
import { evmChain } from "../../../../packages/chains/src/registry.ts";
import type { VaultCall } from "../../../../packages/chains/src/vault.ts";
import { parseUnits } from "../../../../packages/domain/src/units.ts";
import type { Plan, Quote } from "./api.ts";

const STELLAR_DECIMALS = 7;
const CCTP_DECIMALS = 6;
const STELLAR_UNITS_PER_CCTP_UNIT = 10n;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A change the API's `POST /vaults/:vault/transactions` builds, in the shape it reads. */
export type VaultRequest =
  | { action: "deposit" | "withdraw"; asset: "XLM"; amount: string }
  | { action: "add_cash" | "withdraw_cash" | "repay" | "release_reserve"; amount: string }
  | { action: "set_rule"; repayBps: number; reserveBps: number; maxRepay: string }
  | { action: "set_paused"; paused: boolean };

const stellarUnits = (amount: string): bigint => parseUnits(amount, STELLAR_DECIMALS);

export function askOf(vault: string, request: VaultRequest): Ask {
  switch (request.action) {
    case "deposit":
    case "withdraw":
      return { kind: "vault", vault, action: { kind: request.action, asset: STELLAR.xlm, amount: stellarUnits(request.amount) } };
    case "add_cash":
    case "withdraw_cash":
    case "repay":
    case "release_reserve":
      return { kind: "vault", vault, action: { kind: request.action, amount: stellarUnits(request.amount) } };
    case "set_rule":
      return { kind: "vault", vault, action: { kind: "set_rule", repayBps: request.repayBps, reserveBps: request.reserveBps, maxRepay: stellarUnits(request.maxRepay) } };
    case "set_paused":
      return { kind: "vault", vault, action: { kind: "set_paused", paused: request.paused } };
  }
}

function evmAddress(value: string): `0x${string}` {
  if (!EVM_ADDRESS.test(value)) throw new Error(`${value} isn't an EVM address`);
  return `0x${value.slice(2)}`;
}

function domainOf(chain: string): number {
  const found = evmChain(chain);
  if (!found) throw new Error(`Veltrin doesn't pay to ${chain}`);
  return found.domain;
}

/** The vault call the quote the person reviewed becomes under `plan`, as the API builds it. */
export function quotedCall(quote: Pick<Quote, "burn" | "maxFee" | "destinationChain" | "recipient">, plan: Pick<Plan, "borrowed" | "sold">): VaultCall {
  const borrow = stellarUnits(plan.borrowed);
  const sale = plan.sold && { asset: plan.sold.asset, amount: stellarUnits(plan.sold.amount), minimum: stellarUnits(plan.sold.minimum) };
  return {
    method: sale ? "sell_and_pay_out" : borrow > 0n ? "borrow_and_pay_out" : "pay_out",
    borrow,
    sale,
    payout: { amount: stellarUnits(quote.burn), maxFee: stellarUnits(quote.maxFee), domain: domainOf(quote.destinationChain), recipient: evmAddress(quote.recipient) },
  };
}

/** The automatic repayment rule for `vault` with the daily cap the person typed. */
export const repayRuleAsk = (vault: string, cap: string): Ask => ({ kind: "repay_rule", vault, cap: stellarUnits(cap.trim()) });

/** Removing a rule the page lists, by the id the chain gave it. A rule with no id yet isn't on the account. */
export function ruleRemovalAsk(ruleId: number | null | undefined): Ask {
  if (ruleId === null || ruleId === undefined) throw new Error("That rule isn't on your account yet, so there's nothing to remove.");
  return { kind: "remove_rule", ruleId };
}

/** What a scheduled payment's form chose for its rule: who, where, how much each run, how often and from when. */
export function chosenPayOut(draft: { destination: string; recipient: string; amount: string; everyDays: number; startsOn: string }): ChosenPayOut {
  return {
    recipient: evmAddress(draft.recipient.trim()),
    domain: domainOf(draft.destination),
    amount: parseUnits(draft.amount.trim(), CCTP_DECIMALS) * STELLAR_UNITS_PER_CCTP_UNIT,
    everyDays: draft.everyDays,
    startsAt: Date.parse(`${draft.startsOn}T00:00:00Z`) / 1000,
  };
}
