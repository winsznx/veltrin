import { CIRCLE_FORWARD_HOOK, contractBytes, decodeMessage, evmBytes, forwarderHook, type CctpMessage } from "@veltrin/chains/cctp";
import { isAttested, type IrisMessage } from "@veltrin/chains/iris";
import { STELLAR } from "@veltrin/chains/network";
import type { State } from "@veltrin/domain/transfer";
import type { Patch, Transfer } from "@veltrin/store/transfers";
import type { Address, Hex } from "viem";
import { RuleBlocked, amountsOf, type Allocation, type Delivery, type Ports } from "./ports.ts";

const SECOND = 1_000;
const POLL_MS = 2 * SECOND;
const SLOW_POLL_MS = 15 * SECOND;
/** How long Circle's own forwarder gets before we deliver the message ourselves. */
export const FORWARD_GRACE_MS = 120 * SECOND;
/** Our own Stellar submissions are valid for a minute from signing. */
export const SUBMISSION_VALID_MS = 60 * SECOND;
/** When a submission has no hash to look up, how long before the unused nonce may be tried again. */
const BLIND_RETRY_MS = 30 * SECOND;
const HOUR = 3_600 * SECOND;
/** Circle attests a standard burn within about twenty minutes. A confirmed burn with no message after this needs a person. */
export const ATTESTATION_DEADLINE_MS = 6 * HOUR;
/** Money that left an invoice's address with no event saying how, usually because the RPC is behind, stops for a person after this. */
export const EMPTIED_DEADLINE_MS = 24 * HOUR;
/** How often a split the owner's rule blocks is tried again, so it runs soon after they set or resume the rule. */
export const RULE_RETRY_MS = 60 * SECOND;
/** How soon a payout the worker won't relay is looked at again: a tenth of its age, within these bounds. */
const SOMEBODY_ELSE_MIN_MS = 300 * SECOND;
const SOMEBODY_ELSE_MAX_MS = 6 * HOUR;
/**
 * Anyone can sign a payout straight to a vault, and relaying it costs the worker gas, so a payout made
 * outside the app is relayed by the worker only from this amount, in CCTP units, and only this many
 * times a vault in any 24 hours. Circle's forwarder, or anyone holding the attestation, can still finish the rest.
 */
export const OUTSIDE_RELAY_MIN = 1_000_000n;
export const OUTSIDE_RELAYS_PER_DAY = 5;
const DAY = 24 * HOUR;

export interface Move {
  to: State;
  patch?: Patch;
  detail?: Record<string, unknown>;
  /** Runs only after the move is saved, so a crash can never hide something that was sent. */
  send?: () => Promise<void>;
}

export interface Wait {
  waitMs: number;
  /** What it waits for, when that needs somebody to act. */
  problem?: string;
}

export type Outcome = Move | Wait;

const needsAction = (problem: string): Move => ({ to: "ACTION_REQUIRED", patch: { problem }, detail: { problem } });

/** Decides the next move for one transfer by reading the chains. It changes nothing itself. */
export async function step(transfer: Transfer, ports: Ports, now: number): Promise<Outcome> {
  switch (transfer.state) {
    case "SOURCE_SUBMITTING":
    case "SOURCE_UNKNOWN":
      return confirmSource(transfer, ports, now);
    case "ATTESTATION_PENDING":
      return awaitAttestation(transfer, ports, now);
    case "ATTESTED":
      return deliver(transfer, ports, now);
    case "DESTINATION_SUBMITTING":
      return confirmDelivery(transfer, ports, now);
    case "DELIVERY_CONFIRMED":
      return allocate(transfer, ports, now);
    case "ALLOCATING":
      return confirmAllocation(transfer, ports);
    case "SOURCE_REJECTED":
    case "RECONCILED":
    case "ACTION_REQUIRED":
      throw new Error(`transfer ${transfer.id} is settled`);
  }
}

async function confirmSource(transfer: Transfer, ports: Ports, now: number): Promise<Outcome> {
  const { sourceTx, createdAt, sourceValidUntil } = transfer;
  switch (await ports.chain(transfer.sourceDomain).lookUp(sourceTx, createdAt, sourceValidUntil)) {
    case "confirmed":
      return { to: "ATTESTATION_PENDING" };
    case "failed":
      return { to: "SOURCE_REJECTED", detail: { reason: "the burn failed on chain" } };
    case "expired":
      // The node may not index a burn someone wrapped in a fee bump, so Circle has the last word.
      if ((await ports.messages(transfer)).length > 0) return { to: "ATTESTATION_PENDING" };
      return { to: "SOURCE_REJECTED", detail: { reason: "the burn expired without landing" } };
    case "unknown":
      if ((await ports.messages(transfer)).length > 0) return { to: "ATTESTATION_PENDING" };
      break;
    case "pending":
      if (now - createdAt.getTime() < SLOW_POLL_MS) return { waitMs: POLL_MS };
  }
  return transfer.state === "SOURCE_UNKNOWN" ? { waitMs: SLOW_POLL_MS } : { to: "SOURCE_UNKNOWN" };
}

const DELAYS: Record<string, string> = {
  insufficient_fee: "the fee limit is below Circle's fast fee",
  amount_above_max: "the amount is above Circle's limit for a fast transfer",
  insufficient_allowance_available: "Circle's fast allowance is used up for now",
};

/** Why a fast burn is waiting for the source chain's own finality, in words a receipt can show. */
const slowerThanAsked = (reason: string): string =>
  `Circle is moving this at the standard speed because ${DELAYS[reason] ?? `it answered ${reason}`}. It arrives once the source chain is final, which can take about 20 minutes`;

async function awaitAttestation(transfer: Transfer, ports: Ports, now: number): Promise<Outcome> {
  const messages = await ports.messages(transfer);
  if (messages.length === 0 && now - transfer.stateSince.getTime() > ATTESTATION_DEADLINE_MS) {
    return needsAction("the burn confirmed but Circle has no message for it after 6 hours");
  }
  if (messages.length === 0) return { waitMs: POLL_MS };
  const pending = messages.filter((message) => !isAttested(message));
  if (pending.length > 0) {
    const slow = pending.find(({ delayReason }) => delayReason)?.delayReason;
    return slow ? { waitMs: SLOW_POLL_MS, problem: slowerThanAsked(slow) } : { waitMs: POLL_MS };
  }

  const match = messages.find((candidate) => mismatch(transfer, decodeMessage(candidate.message)) === undefined);
  if (!match) {
    const reason = mismatch(transfer, decodeMessage(messages[0]!.message));
    return needsAction(`the burn does not match this payment: ${reason}`);
  }
  const { nonce, amount, feeExecuted, finalityExecuted } = decodeMessage(match.message);
  return {
    to: "ATTESTED",
    patch: { message: match.message, attestation: match.attestation, nonce, amount },
    detail: { nonce, amount: amount.toString(), fee: feeExecuted.toString(), finalityExecuted },
  };
}

/** Names the first field of the burn that differs from what was recorded, if any. */
function mismatch(transfer: Transfer, burned: CctpMessage): string | undefined {
  if (burned.sourceDomain !== transfer.sourceDomain) return "source chain";
  if (burned.destinationDomain !== transfer.destinationDomain) return "destination chain";
  if (transfer.direction === "in") {
    const forwarder = contractBytes(STELLAR.forwarder);
    if (burned.mintRecipient !== forwarder || burned.destinationCaller !== forwarder) return "forwarder";
    if (burned.hookData !== forwarderHook(transfer.recipient)) return "recipient";
    return undefined;
  }
  if (burned.mintRecipient !== evmBytes(transfer.recipient as Address)) return "recipient";
  if (burned.sender !== contractBytes(transfer.vault)) return "vault";
  if (burned.amount !== transfer.amount) return "amount";
  return undefined;
}

async function deliver(transfer: Transfer, ports: Ports, now: number): Promise<Outcome> {
  const message = decodeMessage(transfer.message as Hex);
  const chain = ports.chain(transfer.destinationDomain);
  if (await chain.isDelivered(message)) return recordDelivery(transfer, ports, message);

  const circleDelivers = message.hookData === CIRCLE_FORWARD_HOOK;
  if (circleDelivers && now - transfer.createdAt.getTime() < FORWARD_GRACE_MS) return { waitMs: POLL_MS };

  const refusal = await outsideRelayRefusal(transfer, ports, now);
  if (refusal) {
    const age = now - transfer.createdAt.getTime();
    return { waitMs: Math.min(Math.max(age / 10, SOMEBODY_ELSE_MIN_MS), SOMEBODY_ELSE_MAX_MS), problem: refusal };
  }
  const attested = await currentAttestation(transfer, ports);
  if (!attested) return { waitMs: SLOW_POLL_MS };
  const mint = await chain.prepareMint(attested.message, attested.attestation);
  return {
    to: "DESTINATION_SUBMITTING",
    patch: { ...attested, destinationTx: mint.hash },
    detail: { tx: mint.hash, deliveredBy: "veltrin" },
    send: mint.send,
  };
}

/** Why the worker won't pay gas to relay this payout made outside the app, if it won't. */
async function outsideRelayRefusal(transfer: Transfer, ports: Ports, now: number): Promise<string | undefined> {
  if (!transfer.madeOutsideApp) return undefined;
  if ((transfer.amount ?? 0n) < OUTSIDE_RELAY_MIN) {
    return "this payout was made outside the app and is under the 1 USDC the worker relays itself. Anyone can finish it with Circle's attestation";
  }
  const relayed = await ports.relaysOutsideApp(transfer.vault, new Date(now - DAY), transfer.id);
  if (relayed >= OUTSIDE_RELAYS_PER_DAY) {
    return `the worker already relayed ${OUTSIDE_RELAYS_PER_DAY} payouts made outside the app for this vault in the last 24 hours. Anyone can finish this one with Circle's attestation`;
  }
  return undefined;
}

/** Fast attestations lapse after about a day. The burn still stands, so Circle signs the same nonce again. */
async function currentAttestation(transfer: Transfer, ports: Ports) {
  const height = await ports.chain(transfer.destinationDomain).height();
  const isCurrent = (message: string) => {
    const { expirationBlock } = decodeMessage(message as Hex);
    return expirationBlock === 0n || expirationBlock > height;
  };
  const held = { message: transfer.message!, attestation: transfer.attestation! };
  if (isCurrent(held.message)) return held;

  const messages = await ports.messages(transfer);
  const renewed = messages.filter(isAttested).find(({ message }) => decodeMessage(message).nonce === transfer.nonce && isCurrent(message));
  if (renewed) return { message: renewed.message, attestation: renewed.attestation };
  // While Circle signs again it answers with an empty message, so asking once more would change nothing.
  if (messages.every(isAttested)) await ports.reattest(transfer.nonce!);
  return undefined;
}

async function confirmDelivery(transfer: Transfer, ports: Ports, now: number): Promise<Outcome> {
  const message = decodeMessage(transfer.message as Hex);
  const chain = ports.chain(transfer.destinationDomain);
  if (await chain.isDelivered(message)) return recordDelivery(transfer, ports, message);

  // The nonce is unused, so sending the same message again cannot pay twice.
  const { destinationTx, stateSince } = transfer;
  if (!destinationTx) {
    return now - stateSince.getTime() > BLIND_RETRY_MS
      ? { to: "ATTESTED", detail: { retry: "the mint never appeared" } }
      : { waitMs: POLL_MS };
  }
  const finding = await chain.lookUp(destinationTx, stateSince, validUntil(stateSince));
  return finding === "failed" || finding === "expired"
    ? { to: "ATTESTED", detail: { retry: `the mint ${finding}` } }
    : { waitMs: POLL_MS };
}

const validUntil = (signedBefore: Date) => new Date(signedBefore.getTime() + SUBMISSION_VALID_MS);

/** Confirms a delivery from the chain. Circle and our own records only suggest where to look. */
async function recordDelivery(transfer: Transfer, ports: Ports, message: CctpMessage): Promise<Outcome> {
  const chain = ports.chain(transfer.destinationDomain);
  const candidates = [transfer.destinationTx, ...(await ports.messages(transfer)).map(deliveredIn)];
  let delivery: Delivery | undefined;
  for (const tx of candidates) {
    if (tx && (delivery = await chain.readDelivery(tx, message))) break;
  }
  if (!delivery) return { waitMs: POLL_MS };

  if (delivery.recipient !== transfer.recipient) return needsAction(`delivered to ${delivery.recipient}`);
  const expected = message.amount - message.feeExecuted;
  if (delivery.amount !== expected) return needsAction(`delivered ${delivery.amount} instead of ${expected}`);
  return {
    to: "DELIVERY_CONFIRMED",
    patch: { destinationTx: delivery.tx, delivered: delivery.amount, deliveredPosition: delivery.position ?? null },
    detail: { tx: delivery.tx, delivered: delivery.amount.toString() },
  };
}

const deliveredIn = ({ destinationMintTxHash, forwardTxHash }: IrisMessage) => destinationMintTxHash ?? forwardTxHash;

/**
 * A split that can't run never undoes the delivery. A rule the owner paused or never set is tried
 * again every minute for as long as it takes, and anything else as any failed step is.
 */
async function allocate(transfer: Transfer, ports: Ports, now: number): Promise<Outcome> {
  if (!transfer.invoice) return { to: "RECONCILED" };
  const { allocator } = ports;

  if (!(await allocator.hasFunds(transfer.recipient))) {
    const done = await allocator.findByInvoice(transfer.vault, transfer.invoice, transfer.destinationTx!);
    if (done) return reconciled(done, done.recovered ? "the owner, with recover" : "somebody else");
    const waited = now - transfer.stateSince.getTime();
    if (waited > EMPTIED_DEADLINE_MS) return needsAction("the payment arrived and counts, but it has left the invoice's address and the vault's events no longer show how");
    return { waitMs: waited < SLOW_POLL_MS ? POLL_MS : SLOW_POLL_MS };
  }
  let allocation: Awaited<ReturnType<typeof allocator.prepare>>;
  try {
    allocation = await allocator.prepare(transfer.vault, transfer.invoice);
  } catch (error) {
    if (error instanceof RuleBlocked) return { waitMs: RULE_RETRY_MS, problem: error.message };
    throw error;
  }
  return {
    to: "ALLOCATING",
    patch: { allocationTx: allocation.hash },
    detail: { tx: allocation.hash },
    send: allocation.send,
  };
}

async function confirmAllocation(transfer: Transfer, { allocator }: Ports): Promise<Outcome> {
  const { allocationTx, stateSince, invoice } = transfer;
  const finding = await allocator.lookUp(allocationTx!, stateSince, validUntil(stateSince));
  if (finding === "confirmed") {
    const done = await allocator.read(allocationTx!, invoice!);
    return done ? reconciled(done, "veltrin") : needsAction(`${allocationTx} allocated nothing`);
  }
  // The collection is the guard here: once swept, a second allocation finds nothing to move.
  return finding === "pending" ? { waitMs: POLL_MS } : { to: "DELIVERY_CONFIRMED", detail: { retry: `the allocation ${finding}` } };
}

function reconciled(done: Allocation, by: string): Move {
  const { tx, position } = done;
  const allocation = Object.fromEntries(Object.entries(amountsOf(done)).map(([key, value]) => [key, value.toString()]));
  return {
    to: "RECONCILED",
    patch: { allocationTx: tx, allocation, allocationPosition: position },
    detail: { tx, allocatedBy: by, ...allocation },
  };
}
