import type { Database } from "./database.ts";

export interface NewRepayRule {
  vault: string;
  /** The smart account that owns the vault and holds the rule. */
  wallet: string;
  /** USDC in Stellar's seven decimals. */
  maxAmount: bigint;
  periodSeconds: number;
  notBefore: Date;
}

export interface RepayRule extends NewRepayRule {
  id: string;
  /** The account's context rule id, once the chain shows the rule. */
  ruleId: number | null;
  createdAt: Date;
  confirmedAt: Date | null;
  removedAt: Date | null;
}

export type RepaymentStatus = "sent" | "landed" | "failed";

export interface Repayment {
  id: string;
  /** The hash it was sent under, once the fee relay's answer or its booking gave it. */
  tx: string | null;
  /** The digest of the signed request the fee relay got. Null for one saved before requests were. */
  request: string | null;
  rule: string;
  /** USDC in Stellar's seven decimals. */
  amount: bigint;
  sentAt: Date;
  ledger: number | null;
  status: RepaymentStatus;
}

type Row = Record<string, unknown>;

function toRule(row: Row): RepayRule {
  return {
    id: row.id as string,
    vault: row.vault as string,
    wallet: row.wallet as string,
    maxAmount: BigInt(row.max_amount as string),
    periodSeconds: row.period_seconds as number,
    notBefore: row.not_before as Date,
    ruleId: (row.rule_id as number | null) ?? null,
    createdAt: row.created_at as Date,
    confirmedAt: (row.confirmed_at as Date | null) ?? null,
    removedAt: (row.removed_at as Date | null) ?? null,
  };
}

const toRepayment = (row: Row): Repayment => ({
  id: row.id as string,
  tx: (row.tx as string | null) ?? null,
  request: (row.request as string | null) ?? null,
  rule: row.rule as string,
  amount: BigInt(row.amount as string),
  sentAt: row.sent_at as Date,
  ledger: (row.ledger as number | null) ?? null,
  status: row.status as RepaymentStatus,
});

/** Saves a rule the owner asked for. Nothing repays under it until it's confirmed. */
export async function askForRepayRule(sql: Database, input: NewRepayRule): Promise<RepayRule> {
  const [row] = await sql<Row[]>`
    INSERT INTO repay_rules ${sql({
      vault: input.vault,
      wallet: input.wallet,
      max_amount: input.maxAmount.toString(),
      period_seconds: input.periodSeconds,
      not_before: input.notBefore,
    })}
    RETURNING *`;
  return toRule(row!);
}

export async function findRepayRule(sql: Database, id: string): Promise<RepayRule | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM repay_rules WHERE id = ${id}`;
  return row && toRule(row);
}

/** The vault's live rule, if it has one. */
export async function liveRepayRule(sql: Database, vault: string): Promise<RepayRule | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM repay_rules WHERE vault = ${vault} AND confirmed_at IS NOT NULL AND removed_at IS NULL`;
  return row && toRule(row);
}

/** Every live rule, for the worker. */
export async function liveRepayRules(sql: Database): Promise<RepayRule[]> {
  const rows = await sql<Row[]>`SELECT * FROM repay_rules WHERE confirmed_at IS NOT NULL AND removed_at IS NULL ORDER BY confirmed_at`;
  return rows.map(toRule);
}

/**
 * Marks the rule live under the account's rule id. False if it was already confirmed or removed,
 * or if the vault already has a live rule.
 */
export async function confirmRepayRule(sql: Database, id: string, ruleId: number): Promise<boolean> {
  const rows = await sql`
    UPDATE repay_rules SET rule_id = ${ruleId}, confirmed_at = now()
    WHERE id = ${id} AND confirmed_at IS NULL AND removed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM repay_rules live WHERE live.vault = repay_rules.vault AND live.confirmed_at IS NOT NULL AND live.removed_at IS NULL)
    RETURNING id`;
  return rows.length === 1;
}

/** Marks the rule removed, once the chain no longer shows it. False if it already was. */
export async function markRepayRuleRemoved(sql: Database, id: string): Promise<boolean> {
  const rows = await sql`UPDATE repay_rules SET removed_at = now() WHERE id = ${id} AND removed_at IS NULL RETURNING id`;
  return rows.length === 1;
}

/** Saves a repayment before it's sent, under the digest of its signed request. Returns its id. */
export async function saveRepayment(sql: Database, repayment: { request: string; rule: string; amount: bigint }, now = new Date()): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO repayments ${sql({ request: repayment.request, rule: repayment.rule, amount: repayment.amount.toString(), sent_at: now })}
    RETURNING id`;
  return row!.id;
}

/** Records the hash the fee relay sent a repayment under. */
export async function nameRepayment(sql: Database, id: string, tx: string): Promise<void> {
  await sql`UPDATE repayments SET tx = ${tx} WHERE id = ${id}`;
}

export async function settleRepayment(sql: Database, id: string, status: Exclude<RepaymentStatus, "sent">, ledger: number | null): Promise<void> {
  await sql`UPDATE repayments SET status = ${status}, ledger = ${ledger} WHERE id = ${id}`;
}

/** Forgets a repayment the fee relay never sent. */
export async function forgetRepayment(sql: Database, id: string): Promise<void> {
  await sql`DELETE FROM repayments WHERE id = ${id} AND tx IS NULL`;
}

/** The rule's repayments that went out, latest first. */
export async function repaymentsOf(sql: Database, rule: string, limit = 20): Promise<(Repayment & { tx: string })[]> {
  const rows = await sql<Row[]>`SELECT * FROM repayments WHERE rule = ${rule} AND tx IS NOT NULL ORDER BY sent_at DESC LIMIT ${limit}`;
  return rows.map((row) => ({ ...toRepayment(row), tx: row.tx as string }));
}

/** Repayments still waiting to be seen on the ledger, oldest first. */
export async function unsettledRepayments(sql: Database): Promise<Repayment[]> {
  const rows = await sql<Row[]>`SELECT * FROM repayments WHERE status = 'sent' ORDER BY sent_at`;
  return rows.map(toRepayment);
}
