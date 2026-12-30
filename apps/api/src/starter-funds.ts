import { Networks } from "@stellar/stellar-sdk";
import { SMART_ACCOUNT_WASM, STELLAR } from "@veltrin/chains/network";
import { Unconfirmed } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { deployedBySponsor } from "@veltrin/store/sponsored";
import {
  bookStarterSend,
  findStarterSend,
  noteStarterTransaction,
  releaseStarterSend,
  settleStarterSend,
  starterSentToday,
  type StarterCaps,
  type StarterSend,
} from "@veltrin/store/starter-funds";
import { Refused, RELAY_CAPS, type Assembled } from "./fee-relay.ts";
import { RequestError } from "./payments.ts";

/** XLM in stroops. */
export interface StarterLimits extends StarterCaps {
  /** What each passkey account made on /start is sent, once. */
  amount: bigint;
  /** The most the transfer's own network fee may be. */
  maxFee: bigint;
}

/**
 * 20 XLM covers a passkey owner's whole demo. On 29 Dec 2026 the pool priced XLM at $0.1106, lent
 * against it at a 0.9 collateral factor with USDC's 0.95 liability factor, and set no minimum
 * collateral. A 1 USDC payment to Base borrows 1.054 USDC with Circle's fee, which at the app's 1.25
 * minimum health needs about 13.9 XLM deposited, so 20 leaves room for XLM to fall by about 30%. The
 * fee relay pays every network fee, and the automatic repayment spends the vault's own cash, so the
 * account needs no XLM beyond what it deposits. The day's cap is 20 accounts. The floor keeps ten
 * days of the relay's daily fee cap in the fee account.
 */
export const STARTER_LIMITS: StarterLimits = { amount: 200_000_000n, perDay: 4_000_000_000n, floor: 10_000_000_000n, maxFee: RELAY_CAPS.perTransaction };

/** A booking that never got a transaction is left this long for the one building it, then let go. */
const BUILD_MS = 120_000;

export type StarterOutcome = { status: "landed"; ledger: number; charged: bigint } | { status: "failed" | "expired" | "pending" };

/** What starter funds need from the chain, so they can be tested without one. */
export interface StarterChain {
  /** The fee account, which sends every transfer. */
  readonly payer: string;
  /** The passphrase of the network the RPC answers for. */
  network(): Promise<string>;
  /** The sha256 of the wasm `contract` runs, or null if there's no contract. */
  wasmOf(contract: string): Promise<string | null>;
  /** The fee account's XLM, in stroops. */
  balance(): Promise<bigint>;
  /** The fee account's transfer of `amount` XLM to `account`, on its own authority for that call alone, simulated and ready to sign. */
  assemble(account: string, amount: bigint): Promise<Assembled>;
  /** Signs and sends it, and waits for the ledger. Throws Unconfirmed if it was accepted and hasn't landed yet. */
  send(assembled: Assembled): Promise<{ hash: string; status: string; ledger: number; charged: bigint }>;
  /** What became of a transaction sent after `sentAfter` that a ledger could include until `validUntil`. */
  outcome(hash: string, sentAfter: Date, validUntil: Date): Promise<StarterOutcome>;
}

/** Why Veltrin won't send starter XLM to an account now: no fee account here, not testnet, not made on /start, the day's cap, or the floor. */
export type StarterBlock = "off" | "network" | "account" | "day" | "floor";

export interface StarterStatus {
  /** XLM each account is sent, as a decimal. */
  amount: string;
  sent: { tx: string | null; bookedAt: string; landed: boolean; ledger: number | null } | null;
  /** Set when nothing was sent and asking now would be refused. */
  blocked: StarterBlock | null;
}

const xlm = (stroops: bigint): string => `${stroops / 10_000_000n}.${(stroops % 10_000_000n).toString().padStart(7, "0")}`.replace(/\.?0+$/, "");

const refuse = (status: number, message: string): never => {
  throw new RequestError(status, message);
};

const MANUAL = "Send testnet XLM to your account from any wallet instead";

/** What a server without a fee account answers. */
export const starterOff = (limits: StarterLimits = STARTER_LIMITS): StarterStatus => ({ amount: xlm(limits.amount), sent: null, blocked: "off" });

/**
 * Testnet XLM from Veltrin's fee account, sent once to each passkey account its fee relay deployed,
 * so someone who starts on /start can deposit, borrow and pay without bringing a wallet. Never on
 * any network but testnet, never past the day's cap, and never below the fee account's floor.
 */
export class StarterFunds {
  readonly #sql: Database;
  readonly #chain: StarterChain;
  readonly #serially: <T>(work: () => Promise<T>) => Promise<T>;
  readonly #limits: StarterLimits;
  readonly #passphrase: string;
  #onTestnet: Promise<boolean> | null = null;

  /** `serially` is the fee relay's queue, so a transfer never shares a sequence number with a relayed transaction. */
  constructor(
    sql: Database,
    chain: StarterChain,
    serially: <T>(work: () => Promise<T>) => Promise<T>,
    limits: StarterLimits = STARTER_LIMITS,
    passphrase: string = STELLAR.passphrase,
  ) {
    this.#sql = sql;
    this.#chain = chain;
    this.#serially = serially;
    this.#limits = limits;
    this.#passphrase = passphrase;
  }

  /** What was sent to `account`, or why nothing would be sent now. Reads the chain for a transfer not yet settled. */
  async status(account: string, now: () => Date = () => new Date()): Promise<StarterStatus> {
    const sent = await this.#current(account, now);
    if (sent) return this.#view(sent);
    return { amount: xlm(this.#limits.amount), sent: null, blocked: await this.#blocked(account, now()) };
  }

  /** Sends `account` its starter XLM, or answers with the transfer it already has. */
  async send(account: string, now: () => Date = () => new Date()): Promise<StarterStatus> {
    if (!(await this.#testnet())) refuse(503, `Veltrin sends starter XLM on Stellar testnet only, and this server isn't on testnet. ${MANUAL}`);
    const current = await this.#current(account, now);
    if (current) return this.#view(current);
    if (!(await this.#madeOnStart(account))) refuse(403, "Veltrin sends starter XLM only to a passkey account made on veltrin.xyz/start");
    const balance = await this.#chain.balance();
    const booking = await bookStarterSend(this.#sql, { account, amount: this.#limits.amount, balance, balanceReadAt: now() }, this.#limits, now());
    if ("existing" in booking) return this.#view(booking.existing);
    if ("full" in booking) return refuse(429, `Veltrin has sent all ${xlm(this.#limits.perDay)} testnet XLM it gives out in a day. ${MANUAL}, or ask again tomorrow`);
    if ("low" in booking) {
      console.error(
        `starter XLM stopped for ${account}: the fee account holds ${xlm(booking.balance)} XLM with ${xlm(booking.pending)} XLM still to land, and keeps ${xlm(this.#limits.floor)} XLM for relay fees`,
      );
      return refuse(503, `Veltrin's fee account is keeping what it holds for network fees, so it isn't sending starter XLM right now. ${MANUAL}`);
    }
    return this.#serially(() => this.#transfer(booking.booked, now));
  }

  async #transfer(booked: StarterSend, now: () => Date): Promise<StarterStatus> {
    let assembled: Assembled;
    try {
      assembled = await this.#chain.assemble(booked.account, booked.amount);
    } catch (error) {
      await releaseStarterSend(this.#sql, booked.account, null);
      if (error instanceof Refused) return refuse(502, `the network would refuse the transfer: ${error.message}. Nothing was sent`);
      throw error;
    }
    if (assembled.maxFee > this.#limits.maxFee) {
      await releaseStarterSend(this.#sql, booked.account, null);
      return refuse(502, `the transfer would cost up to ${xlm(assembled.maxFee)} XLM in fees, past the ${xlm(this.#limits.maxFee)} XLM Veltrin pays. Nothing was sent. Try again`);
    }
    // A booking left too long unbuilt may have been let go, and then this one must not be sent.
    if (!(await noteStarterTransaction(this.#sql, booked.account, assembled.hash, assembled.validUntil))) return this.status(booked.account, now);
    let sent;
    try {
      sent = await this.#chain.send(assembled);
    } catch (error) {
      // It may have been accepted, so the booking stays until the chain says it can no longer land.
      if (!(error instanceof Unconfirmed)) console.error(error);
      return this.#view({ ...booked, tx: assembled.hash, validUntil: assembled.validUntil });
    }
    if (sent.status !== "SUCCESS") {
      await releaseStarterSend(this.#sql, booked.account, assembled.hash);
      return refuse(502, `the transfer failed on the ledger, so nothing was sent. Try again. Transaction ${sent.hash}`);
    }
    const landed = await settleStarterSend(this.#sql, booked.account, { ledger: sent.ledger, fee: sent.charged }, now());
    return this.#view(landed ?? { ...booked, tx: sent.hash, ledger: sent.ledger, landedAt: now() });
  }

  /** The account's booking as the chain now shows it. One whose XLM can no longer land is let go. */
  async #current(account: string, now: () => Date): Promise<StarterSend | null> {
    const booked = await findStarterSend(this.#sql, account);
    if (!booked || booked.landedAt) return booked;
    if (booked.tx === null || booked.validUntil === null) {
      if (now().getTime() - booked.bookedAt.getTime() < BUILD_MS) return booked;
      await releaseStarterSend(this.#sql, account, null);
      return findStarterSend(this.#sql, account);
    }
    const found = await this.#chain.outcome(booked.tx, booked.bookedAt, booked.validUntil);
    if (found.status === "pending") return booked;
    if (found.status === "landed") return settleStarterSend(this.#sql, account, { ledger: found.ledger, fee: found.charged }, now());
    await releaseStarterSend(this.#sql, account, booked.tx);
    return null;
  }

  async #blocked(account: string, now: Date): Promise<StarterBlock | null> {
    if (!(await this.#testnet())) return "network";
    if (!(await deployedBySponsor(this.#sql, account))) return "account";
    const today = await starterSentToday(this.#sql, now);
    if (today.amount + this.#limits.amount > this.#limits.perDay) return "day";
    if ((await this.#chain.balance()) - this.#limits.amount < this.#limits.floor) return "floor";
    return null;
  }

  /** Veltrin's relay deployed it, and it runs the smart account code /start makes. */
  async #madeOnStart(account: string): Promise<boolean> {
    if (!(await deployedBySponsor(this.#sql, account))) return false;
    return (await this.#chain.wasmOf(account)) === SMART_ACCOUNT_WASM;
  }

  /** Testnet by this server's own config and by the network its RPC answers for. A wrong answer is kept until restart. */
  #testnet(): Promise<boolean> {
    if (this.#passphrase !== Networks.TESTNET) return Promise.resolve(false);
    this.#onTestnet ??= this.#chain.network().then(
      (passphrase) => passphrase === Networks.TESTNET,
      (error: unknown) => {
        this.#onTestnet = null;
        throw error;
      },
    );
    return this.#onTestnet;
  }

  #view(sent: StarterSend): StarterStatus {
    return {
      amount: xlm(sent.amount),
      sent: { tx: sent.tx, bookedAt: sent.bookedAt.toISOString(), landed: sent.landedAt !== null, ledger: sent.ledger },
      blocked: null,
    };
  }
}
