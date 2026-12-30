import { ArrowDownLeft, CircleCheck, Clock, Link2, Send, TriangleAlert } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { Receipt, TransferState } from "../lib/api.ts";
import { clockSeconds, fromUnits, money, owed, short } from "../lib/format.ts";
import { Avatar } from "./avatar.tsx";
import { ChainTag, Logo, StellarTag } from "./brand.tsx";
import { CopyButton, TxLink } from "./copy.tsx";
import { FUNDS_LABEL, TransferPill } from "./status.tsx";
import { useTimeZone } from "../lib/time-zone.tsx";
import { entriesBeforeFollowing } from "../lib/receipt-timeline.ts";

const ORDER: TransferState[] = ["SOURCE_SUBMITTING", "SOURCE_UNKNOWN", "ATTESTATION_PENDING", "ATTESTED", "DESTINATION_SUBMITTING", "DELIVERY_CONFIRMED", "ALLOCATING", "RECONCILED"];
const rank = (state: TransferState): number => ORDER.indexOf(state);

const STATE_LABEL: Record<TransferState, string> = {
  SOURCE_SUBMITTING: "Sent to the source chain",
  SOURCE_UNKNOWN: "Checking the source chain",
  SOURCE_REJECTED: "Refused by the source chain",
  ATTESTATION_PENDING: "Burn confirmed, waiting for Circle",
  ATTESTED: "Signed by Circle",
  DESTINATION_SUBMITTING: "Delivering on the destination chain",
  DELIVERY_CONFIRMED: "Delivered",
  ALLOCATING: "Splitting",
  RECONCILED: "Settled",
  ACTION_REQUIRED: "Stopped for a look",
};


/** Receipts from before the API named the chain were all Base. */
const BASE = { key: "base-sepolia", name: "Base Sepolia" };

interface Stage {
  label: string;
  detail: string;
  reached: TransferState;
}

const evmName = (receipt: Receipt): string => (receipt.chain ?? BASE).name.replace(/ Sepolia$/, "");

function stages(receipt: Receipt): Stage[] {
  const out = receipt.direction === "out";
  const from = out ? "Stellar" : evmName(receipt);
  const to = out ? evmName(receipt) : "Stellar";
  const list: Stage[] = [
    { label: `Sent on ${from}`, detail: out ? "Your vault burned the USDC" : "The payer burned the USDC", reached: "ATTESTATION_PENDING" },
    { label: "Signed by Circle", detail: "Circle attested the burn", reached: "ATTESTED" },
    { label: `Delivered on ${to}`, detail: out ? "USDC minted to the recipient" : "USDC minted to the invoice's address", reached: "DELIVERY_CONFIRMED" },
  ];
  if (!out) list.push({ label: "Split", detail: "Debt repaid, reserve topped up, the rest to you", reached: "RECONCILED" });
  return list;
}

/**
 * Where a transfer stands, stage by stage, with the time each one was confirmed. A payout made
 * outside the app is dated by its burn's own ledger, which can be hours before the worker found it.
 */
export function Stages({ receipt }: { receipt: Receipt }): ReactNode {
  const zone = useTimeZone();
  const stopped = receipt.state === "ACTION_REQUIRED" || receipt.state === "SOURCE_REJECTED";
  const reachedAt = (state: TransferState) => receipt.timeline.find((entry) => rank(entry.state) >= rank(state) && rank(entry.state) >= 0)?.at;
  const list = stages(receipt);
  const current = list.findIndex((stage) => !reachedAt(stage.reached));
  const burnedAt = receipt.madeOutsideApp ? receipt.timeline[0]?.at : undefined;
  return (
    <ol className="stages">
      {list.map((stage, index) => {
        const confirmedAt = reachedAt(stage.reached);
        const at = index === 0 && confirmedAt ? (burnedAt ?? confirmedAt) : confirmedAt;
        const status = at ? "done" : index === current ? (stopped ? "stopped" : "now") : "later";
        return (
          <li key={stage.label} className={`stage stage-${status}`} aria-current={status === "now" ? "step" : undefined}>
            <span className="stage-dot" aria-hidden="true">
              {status === "done" && <CircleCheck className="i" />}
              {status === "now" && <Clock className="i" />}
            </span>
            <span className="stage-text">
              <b>{stage.label}</b>
              <small>{at ? `${stage.detail}, ${clockSeconds(at, zone)}` : status === "now" ? "Happening now" : status === "stopped" ? "Didn't happen" : "Next"}</small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function receiptHeadline(receipt: Receipt): string {
  const value = receipt.delivered ?? receipt.sent;
  const amountText = value ? `${money(value)} USDC` : "USDC";
  const evm = evmName(receipt);
  if (receipt.direction === "out") {
    const to = `${short(receipt.recipient)} on ${evm}`;
    if (receipt.funds === "not_sent") return "Nothing left the vault.";
    if (receipt.funds === "delivered") return `${amountText} delivered to ${to}.`;
    if (receipt.funds === "needs_attention") return `${amountText} to ${to} needs a look.`;
    return `${amountText} on its way to ${to}.`;
  }
  if (receipt.funds === "delivered") return `Got paid ${amountText} from ${evm}.`;
  if (receipt.funds === "needs_attention") return `A payment of ${amountText} from ${evm} needs a look.`;
  if (receipt.funds === "not_sent") return `That payment never left ${evm}.`;
  return `${amountText} on its way from ${evm}.`;
}

/** Income that arrived but can't be split until something is fixed. The payment itself is done. */
export function SplitWarning({ warning }: { warning: string | null }): ReactNode {
  if (!warning) return null;
  return (
    <div className="notice notice-warn">
      <TriangleAlert className="i" aria-hidden="true" />
      <div>
        <b>Paid, but not split yet.</b>
        <p>{warning}</p>
      </div>
    </div>
  );
}

/** Every digit the contract moved, so the three parts visibly add up to what was received. */
function exact(value: string): string {
  return money(value, Math.max(2, value.split(".")[1]?.length ?? 0));
}

export function Split({ allocation }: { allocation: NonNullable<Receipt["allocation"]> }): ReactNode {
  const parts = [
    { key: "repaid", label: "Repaid debt", value: fromUnits(allocation.repaid, 7), tone: 1 },
    { key: "reserved", label: "To your reserve", value: fromUnits(allocation.reserved, 7), tone: 2 },
    { key: "released", label: "To your wallet", value: fromUnits(allocation.released, 7), tone: 3 },
  ];
  return (
    <section className="rcpt-block">
      <h2>How this payment split</h2>
      <div className="split-bar rcpt-split" style={{ gridTemplateColumns: parts.map(({ value }) => `${Math.max(Number(value), 0.0001)}fr`).join(" ") }}>
        {parts.map(({ key, tone }) => (
          <span key={key} className={`tone-${tone}`} />
        ))}
      </div>
      <dl className="kv">
        {parts.map(({ key, label, value, tone }) => (
          <div key={key}>
            <dt>
              <i className={`key-swatch tone-${tone}`} aria-hidden="true" />
              {label}
            </dt>
            <dd>{exact(value)}</dd>
          </div>
        ))}
        <div className="total">
          <dt>Received</dt>
          <dd>{exact(fromUnits(allocation.received, 7))}</dd>
        </div>
      </dl>
    </section>
  );
}

/** The proof of one transfer: amounts, the split, and every hash on both chains. */
export function ReceiptView({ receipt, invoiceTitle }: { receipt: Receipt; invoiceTitle?: string }): ReactNode {
  const zone = useTimeZone();
  const out = receipt.direction === "out";
  const evm = receipt.chain ?? BASE;
  const link = `${window.location.origin}/receipt/${receipt.id}`;
  const followedAfter = entriesBeforeFollowing(receipt);
  const followed = receipt.followedAt && (
    <li className="timeline-note">
      <time dateTime={receipt.followedAt}>{clockSeconds(receipt.followedAt, zone)}</time>
      <span>The worker found this payout on Stellar and started following it</span>
    </li>
  );
  return (
    <article className="rcpt" aria-label="Receipt">
      <header className="rcpt-head">
        <div className="rcpt-who">
          {out ? (
            <Avatar address={receipt.recipient} size={44} />
          ) : (
            <span className="rcpt-in">
              <ArrowDownLeft className="i" aria-hidden="true" />
            </span>
          )}
          <div>
            <b>{out ? (receipt.scheduled?.memo ?? invoiceTitle ?? `Payment to ${evm.name}`) : invoiceTitle ? `Income for ${invoiceTitle}` : `Income from ${evm.name}`}</b>
            {receipt.madeOutsideApp && <small className="rcpt-note">Made outside the app</small>}
            <span className="rcpt-route">
              {out ? <StellarTag /> : <ChainTag chain={evm.key} label={evm.name} />}
              <Send className="i" aria-hidden="true" />
              {out ? <ChainTag chain={evm.key} label={evm.name} /> : <StellarTag />}
            </span>
            {receipt.scheduled && <small className="rcpt-run">Scheduled run due {receipt.scheduled.dueOn}</small>}
          </div>
        </div>
        <TransferPill state={receipt.state} direction={receipt.direction} />
      </header>

      <section className="rcpt-block">
        <dl className="kv">
          <div>
            <dt>{out ? "Recipient" : "Paid into"}</dt>
            <dd>
              <span className="addr">
                <code title={receipt.recipient}>{short(receipt.recipient)}</code>
                <CopyButton value={receipt.recipient} label={out ? "Copy the recipient's address" : "Copy the address it was paid into"} />
              </span>
            </dd>
          </div>
          <div>
            <dt>{out ? "Left the vault" : "Sent by the payer"}</dt>
            <dd>{receipt.sent ? `${money(receipt.sent, 6)} USDC` : "Not known yet"}</dd>
          </div>
          <div>
            <dt>
              <Logo name="circle" size={16} decorative />
              Circle fee
            </dt>
            <dd>{receipt.fee ? `${owed(receipt.fee, 6)} USDC` : "Known once delivered"}</dd>
          </div>
          <div className="total">
            <dt>{out ? "Recipient got" : "Delivered"}</dt>
            <dd>{receipt.delivered ? `${money(receipt.delivered, 6)} USDC` : FUNDS_LABEL[receipt.funds]}</dd>
          </div>
          <div>
            <dt>Speed</dt>
            <dd>{receipt.speed === "fast" ? "Fast transfer" : "Standard transfer"}</dd>
          </div>
        </dl>
      </section>

      {receipt.allocation && <Split allocation={receipt.allocation} />}

      <section className="rcpt-block">
        <h2>Check it yourself</h2>
        <dl className="kv">
          <div>
            <dt>Burn on {receipt.transactions.burn.chain}</dt>
            <dd>
              <TxLink tx={receipt.transactions.burn} />
            </dd>
          </div>
          <div>
            <dt>Mint on {out ? (receipt.chain ?? BASE).name : "Stellar testnet"}</dt>
            <dd>{receipt.transactions.mint ? <TxLink tx={receipt.transactions.mint} /> : <span className="muted">Not yet</span>}</dd>
          </div>
          {!out && (
            <div>
              <dt>Split on Stellar testnet</dt>
              <dd>{receipt.transactions.allocation ? <TxLink tx={receipt.transactions.allocation} /> : <span className="muted">Not yet</span>}</dd>
            </div>
          )}
        </dl>
      </section>

      {receipt.timeline.length > 0 && (
        <section className="rcpt-block">
          <h2>Timeline</h2>
          <ol className="timeline">
            {receipt.timeline.map((entry, index) => (
              <Fragment key={`${entry.state}-${index}`}>
                {index === followedAfter && followed}
                <li>
                  <time dateTime={entry.at}>{clockSeconds(entry.at, zone)}</time>
                  <span>{STATE_LABEL[entry.state]}</span>
                </li>
              </Fragment>
            ))}
            {followedAfter === receipt.timeline.length && followed}
          </ol>
          <p className="hint">Each step as the worker recorded it.</p>
        </section>
      )}

      <footer className="rcpt-share">
        <Link2 className="i" aria-hidden="true" />
        <span>
          Anyone with this link can check this receipt. It shows amounts, addresses, hashes and the invoice or schedule's title.
        </span>
        <CopyButton value={link} label="Copy receipt link" />
      </footer>
    </article>
  );
}
