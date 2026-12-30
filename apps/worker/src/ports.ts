import type { CctpMessage } from "@veltrin/chains/cctp";
import type { IrisMessage } from "@veltrin/chains/iris";
import type { Finding } from "@veltrin/chains/stellar";
import type { Transfer } from "@veltrin/store/transfers";

export interface Delivery {
  tx: string;
  recipient: string;
  /** What the recipient actually received, in CCTP units. */
  amount: bigint;
  /** Where on Stellar's ledger it landed. Left out on EVM chains. */
  position?: bigint;
}

export interface Submission {
  /** Known before sending, when the chain allows that. */
  hash: string | null;
  /** After this moment it can't land. Left out when nothing limits it. */
  validUntil?: Date;
  send(): Promise<void>;
}

export interface Chain {
  height(): Promise<bigint>;
  /** `validUntil` is null when nothing limits how late the transaction can land. */
  lookUp(tx: string, sentAfter: Date, validUntil: Date | null): Promise<Finding>;
  isDelivered(message: CctpMessage): Promise<boolean>;
  prepareMint(message: string, attestation: string): Promise<Submission>;
  /** Reads what `tx` really delivered for this message, or nothing if it did not deliver it. */
  readDelivery(tx: string, message: CctpMessage): Promise<Delivery | undefined>;
}

export interface Allocation {
  tx: string;
  received: bigint;
  repaid: bigint;
  reserved: bigint;
  released: bigint;
  /** Where on the ledger it ran. */
  position?: bigint;
  /** The owner took the money back with `recover`, so all of it went to them and the rule never ran. */
  recovered?: true;
}

/** Only the amounts of an allocation, as its receipt shows them. */
export const amountsOf = ({ tx: _tx, position: _position, recovered: _recovered, ...amounts }: Allocation): Record<string, bigint> => amounts;

/** The vault won't split anything until its owner sets or resumes the rule. The message says which. */
export class RuleBlocked extends Error {}

/** Applies the owner's rule to a collection. */
export interface Allocator {
  /** Whether the collection holds at least `atLeast` USDC units, one by default. */
  hasFunds(collection: string, atLeast?: bigint): Promise<boolean>;
  /** Throws RuleBlocked while the vault's rule is paused or unset. */
  prepare(vault: string, invoice: Uint8Array): Promise<Submission>;
  lookUp(tx: string, sentAfter: Date, validUntil: Date): Promise<Finding>;
  read(tx: string, invoice: Uint8Array): Promise<Allocation | undefined>;
  /** Finds what first emptied this invoice's address of USDC after `afterTx`: an allocation, whoever submitted it, or the owner's `recover`. */
  findByInvoice(vault: string, invoice: Uint8Array, afterTx: string): Promise<Allocation | undefined>;
}

export interface Ports {
  chain(domain: number): Chain;
  allocator: Allocator;
  messages(transfer: Transfer): Promise<IrisMessage[]>;
  reattest(nonce: string): Promise<void>;
  /** How many payouts made outside the app for `vault`, other than `except`, the worker relayed itself since `since`. */
  relaysOutsideApp(vault: string, since: Date, except: string): Promise<number>;
}

/** The ports that reach the chains and Circle. The worker's own records supply the rest. */
export type ChainPorts = Omit<Ports, "relaysOutsideApp">;
