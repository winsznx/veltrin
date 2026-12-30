import { randomUUID } from "node:crypto";
import { isHex, type Hex } from "viem";
import { collectionOf, invoiceKey } from "@veltrin/chains/addresses";
import { STELLAR } from "@veltrin/chains/network";
import { EVM_CHAINS, evmChain, inboundSpeed, incomeChains, type EvmChain } from "@veltrin/chains/registry";
import { OperationUnconfirmed } from "@veltrin/chains/gasless";
import type { BurnReading, CollectionPayment } from "@veltrin/chains/payment";
import { toCctpUnits } from "@veltrin/chains/vault";
import type { Speed } from "@veltrin/domain/finality";
import { fundsState, splitWarning } from "@veltrin/domain/transfer";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import {
  confirmDemoPayment,
  createInvoice as saveInvoice,
  demoSpentToday,
  findInvoice,
  forgetUnpaidInvoice,
  listInvoices,
  markListed,
  releaseDemoPayment,
  reserveDemoPayment,
  staleUnlistedInvoices,
  type Invoice,
} from "@veltrin/store/invoices";
import { receivedInto } from "@veltrin/store/received";
import { listByInvoice, type Transfer } from "@veltrin/store/transfers";
import { RequestError, registerBurn } from "./payments.ts";
import { prepareAction, requireVault, type Prepared, type VaultChain } from "./vaults.ts";

const CCTP_DECIMALS = 6;
const MAX_INVOICE = 1_000_000n * 1_000_000n;
const MAX_TITLE = 80;
/** An invoice whose address nobody opened in this long is forgotten, unless its address holds anything. */
const UNOPENED_KEPT_MS = 24 * 60 * 60 * 1000;
/** How many old unopened invoices one new invoice looks at, so making one stays quick. */
const STALE_CHECKED = 20;

/** The demo payer spends the owner's test funds, so each payment, each vault's day and the whole day are capped. */
export const DEMO_LIMITS = { perPayment: 5_000_000n, perVault: 5_000_000n, perDay: 30_000_000n };

export interface InvoiceChain {
  exists(contract: string): Promise<boolean>;
  /** The USDC an address holds, in Stellar units. */
  usdcHeld(address: string): Promise<bigint>;
  paymentCalls(source: EvmChain, amount: bigint, collection: string, speed: Speed): Promise<CollectionPayment>;
  /** What Circle will still move at the fast speed right now, or null when that can't be read. */
  fastAllowance(): Promise<bigint | null>;
  readBurn(source: EvmChain, tx: string, collection: string): Promise<BurnReading>;
}

/** The demo reserve on Base: what it holds, and a payment into a collection that returns the burn's hash. Payments go out one at a time. */
export interface DemoPayer {
  balance(): Promise<bigint>;
  pay(amount: bigint, collection: string): Promise<Hex>;
}

/** Gas is paid in USDC from the same balance, so a payment needs this much on top. */
const DEMO_GAS = 100_000n;

const refuse = (message: string, status = 400): never => {
  throw new RequestError(status, message);
};

const cctp = (units: bigint) => formatUnits(units, CCTP_DECIMALS);

/** Names a list in prose: "Base Sepolia, Ethereum Sepolia or Arbitrum Sepolia". */
const inWords = (names: string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse("the body must be a JSON object");
  return value as Record<string, unknown>;
}

async function existing(sql: Database, id: string): Promise<Invoice> {
  return (await findInvoice(sql, id)) ?? refuse("no such invoice", 404);
}

/**
 * Whether what is on its way pays the rest of an invoice, so a payer should wait for it. A burn too
 * small to is no reason to close the checkout. A payment whose amount isn't known yet may be the whole.
 */
const settlesWhenLanded = (moving: Transfer[], owed: bigint): boolean =>
  moving.some(({ amount }) => amount === null) || (moving.length > 0 && moving.reduce((sum, { amount }) => sum + (amount ?? 0n), 0n) >= owed);

/**
 * The invoice as a payer or its owner sees it. Paid means delivered and counted, never just sent:
 * a payment Veltrin followed in counts once it is delivered, and USDC sent straight to the address
 * counts once an allocation has applied the owner's rule to it.
 */
async function show(sql: Database, chain: InvoiceChain, invoice: Invoice) {
  const [open, transfers, received] = await Promise.all([
    chain.exists(invoice.collection),
    listByInvoice(sql, invoice.invoice),
    receivedInto(sql, invoice),
  ]);
  if (open && !invoice.listedAt) await markListed(sql, invoice.id);
  const delivered = toCctpUnits(received);
  const moving = transfers.filter(({ state }) => ["in_transit", "unconfirmed"].includes(fundsState(state)));
  const status = !open ? "not_open" : delivered >= invoice.amount ? "paid" : settlesWhenLanded(moving, invoice.amount - delivered) ? "paying" : delivered > 0n ? "partly_paid" : "open";
  return {
    id: invoice.id,
    vault: invoice.vault,
    title: invoice.title,
    amount: cctp(invoice.amount),
    dueOn: invoice.dueOn,
    createdAt: invoice.createdAt.toISOString(),
    collection: invoice.collection,
    network: inWords(incomeChains().map(({ name }) => name)),
    destination: "Stellar testnet",
    status,
    received: cctp(delivered),
    /** Why a payment that arrived isn't split yet and what fixes it, or null. It never changes what was received. */
    splitWarning: transfers.map(splitWarning).find((warning) => warning !== null) ?? null,
    payments: transfers.map((transfer) => ({
      transfer: transfer.id,
      state: transfer.state,
      funds: fundsState(transfer.state, transfer.delivered),
      sent: transfer.amount === null ? null : cctp(transfer.amount),
      delivered: transfer.delivered === null ? null : cctp(transfer.delivered),
      createdAt: transfer.createdAt.toISOString(),
    })),
  };
}

function readTerms(body: Record<string, unknown>) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length === 0 || title.length > MAX_TITLE) refuse(`title must be 1 to ${MAX_TITLE} characters`);
  if (typeof body.amount !== "string") refuse("amount must be a decimal string");
  let amount;
  try {
    amount = parseUnits(body.amount as string, CCTP_DECIMALS);
  } catch (error) {
    return refuse(`amount: ${(error as Error).message}`);
  }
  if (amount <= 0n || amount > MAX_INVOICE) refuse("amount must be above zero and at most 1,000,000 USDC");
  const dueOn = body.dueOn ?? null;
  if (dueOn !== null && (typeof dueOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn) || Number.isNaN(Date.parse(dueOn)))) {
    refuse("dueOn must be a date like 2027-01-31");
  }
  return { title, amount, dueOn: dueOn as string | null };
}

/**
 * Saves the invoice's terms and returns the one transaction that opens its address on Stellar.
 * Anyone may ask, so the invoice stays out of the vault's list until the owner opens it.
 */
export async function createInvoice(sql: Database, chain: VaultChain & InvoiceChain, prepared: Prepared, input: unknown, now = Date.now()) {
  const body = record(input);
  const vault = requireVault(typeof body.vault === "string" ? body.vault : "");
  const terms = readTerms(body);
  const id = randomUUID();
  const key = invoiceKey(id);
  // Preparing the transaction reads the vault first, so nothing is saved for an address that isn't a Veltrin vault.
  const open = await prepareAction(chain, prepared, vault, { kind: "open_collection", invoice: key }, now);
  await forgetUnopened(sql, chain);
  const invoice = await saveInvoice(sql, { id, vault, invoice: key, collection: collectionOf(vault, key), ...terms });
  return { invoice: await show(sql, chain, invoice), open };
}

/**
 * Forgets invoices nobody opened within a day, so requests can't pile up, but never one whose address
 * has received anything. One a transfer or sweep paid is never looked at. One whose address is open is
 * listed, as showing it would. One whose address holds USDC is kept, since only its row knows the
 * invoice key that lets the vault sweep it.
 */
async function forgetUnopened(sql: Database, chain: InvoiceChain): Promise<void> {
  const stale = await staleUnlistedInvoices(sql, UNOPENED_KEPT_MS, STALE_CHECKED);
  await Promise.all(
    stale.map(async ({ id, collection }) => {
      if (await chain.exists(collection)) await markListed(sql, id);
      else if ((await chain.usdcHeld(collection)) === 0n) await forgetUnpaidInvoice(sql, id);
    }),
  );
}

export type InvoiceView = Awaited<ReturnType<typeof show>>;

export async function getInvoice(sql: Database, chain: InvoiceChain, id: string): Promise<InvoiceView> {
  return show(sql, chain, await existing(sql, id));
}

/** An invoice to print. One the owner never opened isn't theirs to send yet. */
export async function printableInvoice(sql: Database, chain: InvoiceChain, id: string): Promise<InvoiceView> {
  const invoice = await getInvoice(sql, chain, id);
  if (invoice.status === "not_open") refuse("the owner hasn't opened this invoice yet", 409);
  return invoice;
}

export async function vaultInvoices(sql: Database, chain: InvoiceChain, vault: string): Promise<InvoiceView[]> {
  const invoices = await listInvoices(sql, requireVault(vault), 50);
  return Promise.all(invoices.map((invoice) => show(sql, chain, invoice)));
}

/** A fresh transaction to open the invoice's address, for an owner who didn't sign the first one. */
export async function openInvoice(sql: Database, chain: VaultChain & InvoiceChain, prepared: Prepared, id: string, now = Date.now()) {
  const invoice = await existing(sql, id);
  if (await chain.exists(invoice.collection)) refuse("this invoice is already open", 409);
  return prepareAction(chain, prepared, invoice.vault, { kind: "open_collection", invoice: invoice.invoice }, now);
}

/** The demo payer and a checkout that names no chain pay from the first proven one. */
const DEFAULT_SOURCE = EVM_CHAINS["base-sepolia"];

/** A chain a payer may pay from: one with a proven income transfer. */
function payingChain(key: unknown): EvmChain {
  if (key === undefined || key === null) return DEFAULT_SOURCE;
  const chain = typeof key === "string" ? evmChain(key) : undefined;
  if (!chain) return refuse("chain must be a chain key such as base-sepolia");
  if (!incomeChains().includes(chain)) return refuse(`payments from ${chain.name} aren't offered: none has been proven yet`);
  return chain;
}

/** The fast speed where Circle offers it and has allowance left for the amount, since a fast burn past that waits like a standard one but still sets a fast fee. */
async function speedFrom(source: EvmChain, chain: InvoiceChain, amount: bigint): Promise<Speed> {
  const speed = inboundSpeed(source);
  if (speed === "standard") return speed;
  const allowance = await chain.fastAllowance();
  return allowance !== null && allowance < amount ? "standard" : speed;
}

/** The calls a payer's own wallet sends on `from`: approve, then burn into the invoice's address. */
export async function checkout(sql: Database, chain: InvoiceChain, id: string, from?: string) {
  const source = payingChain(from);
  const invoice = await existing(sql, id);
  if (!(await chain.exists(invoice.collection))) refuse("the owner hasn't opened this invoice yet", 409);
  const speed = await speedFrom(source, chain, invoice.amount);
  const { calls, burn, maxFee } = await chain.paymentCalls(source, invoice.amount, invoice.collection, speed);
  return {
    chain: source.key,
    chainName: source.name,
    chainId: source.chainId,
    usdc: source.usdc,
    amount: cctp(invoice.amount),
    send: cctp(burn),
    maxFee: cctp(maxFee),
    speed,
    // Polygon, which has no fast transfer, is final within seconds. The other chains take Ethereum's finality.
    landsIn: speed === "standard" && source.offersFast ? "about 20 minutes" : "about half a minute",
    calls,
  };
}

async function track(sql: Database, invoice: Invoice, source: EvmChain, sourceTx: string, speed: Speed, amount: bigint | null) {
  const transfer = await registerBurn(sql, {
    direction: "in",
    speed,
    sourceDomain: source.domain,
    destinationDomain: STELLAR.domain,
    sourceTx,
    sourceValidUntil: null,
    vault: invoice.vault,
    recipient: invoice.collection,
    invoice: invoice.invoice,
    amount,
  });
  return { transfer: transfer.id, state: transfer.state };
}

/**
 * Starts tracking a payer's burn once Base shows it really pays this invoice's address.
 * Nothing is recorded on the payer's word alone.
 */
export async function reportPayment(sql: Database, chain: InvoiceChain, id: string, input: unknown) {
  const invoice = await existing(sql, id);
  const body = record(input);
  const source = payingChain(body.chain);
  const { sourceTx } = body;
  if (typeof sourceTx !== "string" || !isHex(sourceTx) || sourceTx.length !== 66) refuse(`sourceTx must be a ${source.name} transaction hash`);
  const burn = await chain.readBurn(source, sourceTx as string, invoice.collection);
  if (burn.status === "pending") refuse(`${source.name} hasn't confirmed that transaction yet. Try again in a few seconds`, 409);
  if (burn.status === "failed") refuse(`that transaction failed on ${source.name}, so nothing was sent`, 422);
  if (burn.status === "not_a_payment") refuse("that transaction doesn't pay this invoice's address", 422);
  if (burn.status !== "burned") return refuse("that transaction can't be read", 422);
  return track(sql, invoice, source, (sourceTx as string).toLowerCase(), burn.speed, burn.amount);
}

function vaultCapMessage(vaultLeft: bigint): string {
  const share = `the demo payer sends up to ${cctp(DEMO_LIMITS.perVault)} USDC a day to each vault`;
  if (vaultLeft === 0n) return `${share}, and this vault has had its share today. Try again tomorrow or pay from your own Base wallet`;
  return `${share}, and this vault has ${cctp(vaultLeft)} USDC of it left today. Make an invoice for that much or less, or pay from your own Base wallet`;
}

/** Pays the invoice from the demo reserve, so a visitor without Base funds can watch income arrive. */
export async function demoPayment(sql: Database, chain: InvoiceChain, payer: DemoPayer | null, id: string) {
  if (!payer) return refuse("the demo payer isn't available on this server", 503);
  const invoice = await existing(sql, id);
  if (invoice.amount > DEMO_LIMITS.perPayment) refuse(`the demo payer sends at most ${cctp(DEMO_LIMITS.perPayment)} USDC. Make an invoice for less`, 422);
  if (!(await chain.exists(invoice.collection))) refuse("open the invoice before asking for a payment", 409);
  if ((await payer.balance()) < invoice.amount + DEMO_GAS) refuse("the demo payer is out of test USDC. Pay from your own Base wallet instead", 503);
  const reservation = await reserveDemoPayment(sql, invoice.id, invoice.amount, DEMO_LIMITS);
  if ("full" in reservation && reservation.full === "day") return refuse("the demo payer has spent today's test funds. Try again tomorrow or pay from your own Base wallet", 429);
  if ("full" in reservation) return refuse(vaultCapMessage(reservation.vaultLeft), 429);
  let sourceTx;
  try {
    sourceTx = await payer.pay(invoice.amount, invoice.collection);
  } catch (error) {
    console.error(error);
    if (error instanceof OperationUnconfirmed) return refuse("the demo payer sent it, and Base hasn't confirmed it yet. Don't ask again: this page shows the payment within a minute or two of it landing", 504);
    await releaseDemoPayment(sql, reservation.reserved);
    return refuse("the demo payer couldn't send on Base just now. Nothing was sent. Try again", 502);
  }
  await confirmDemoPayment(sql, reservation.reserved, sourceTx);
  return track(sql, invoice, DEFAULT_SOURCE, sourceTx.toLowerCase(), inboundSpeed(DEFAULT_SOURCE), null);
}

export async function demoAllowance(sql: Database, payer: DemoPayer | null) {
  const spent = await demoSpentToday(sql);
  const capLeft = DEMO_LIMITS.perDay > spent ? DEMO_LIMITS.perDay - spent : 0n;
  const held = payer ? await payer.balance().catch((error: unknown) => (console.error("demo payer balance unread", error), null)) : 0n;
  const caps = { perPayment: cctp(DEMO_LIMITS.perPayment), perVault: cctp(DEMO_LIMITS.perVault) };
  if (held === null) return { available: true, ...caps, leftToday: cctp(capLeft) };
  const fundsLeft = held > DEMO_GAS ? held - DEMO_GAS : 0n;
  return { available: payer !== null, ...caps, leftToday: cctp(capLeft < fundsLeft ? capLeft : fundsLeft) };
}
