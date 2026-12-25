import { ArrowDownLeft, CircleX, Send, ShieldX } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { ActivityItem, PayoutActivity, RefusalActivity, TransferActivity } from "../lib/api.ts";
import { clock, day, fromUnits, money, short } from "../lib/format.ts";
import { useTimeZone } from "../lib/time-zone.tsx";
import { Avatar } from "./avatar.tsx";
import { ChainTag } from "./brand.tsx";
import { Pill, TransferPill } from "./status.tsx";

/** The vault's functions, named the way the app's own screens name the action. */
const CALLS: Record<string, string> = {
  deposit: "Add collateral",
  withdraw: "Withdraw collateral",
  borrow: "Borrow",
  repay: "Repay",
  pay_out: "Pay out",
  borrow_and_pay_out: "Pay out on credit",
  sell: "Sell collateral",
  sell_and_pay_out: "Sell and pay out",
  withdraw_cash: "Withdraw cash",
  release_reserve: "Release the reserve",
  set_rule: "Change the rule",
  set_paused: "Pause the vault",
  open_collection: "Open an invoice",
  allocate: "Split income",
  recover: "Recover from an invoice",
};

const OUTSIDE = "made outside the app";

/** The activity page's filter for refused calls, as its URL names it: `/app/activity?show=refused`. */
export const REFUSED_FILTER = "refused";

function note(item: TransferActivity): string {
  if (item.direction === "out") return item.madeOutsideApp ? OUTSIDE : item.funds === "not_sent" ? "Nothing left the vault" : "From your vault on Stellar";
  if (item.allocation) {
    const repaid = `${money(fromUnits(item.allocation.repaid, 7))} repaid by your rule`;
    return item.paymentsInAllocation > 1 ? `${repaid}, across ${item.paymentsInAllocation} payments` : repaid;
  }
  return item.invoice ? item.invoice.title : item.chain ? `From ${item.chain.name}` : "Income";
}

function useWhen(createdAt: string): string {
  const timeZone = useTimeZone();
  return Date.now() - Date.parse(createdAt) < 20 * 60 * 60 * 1000 ? clock(createdAt, timeZone) : day(createdAt, timeZone);
}

function TransferBody({ item }: { item: TransferActivity }): ReactNode {
  const when = useWhen(item.createdAt);
  const out = item.direction === "out";
  const value = item.delivered ?? item.sent;
  return (
    <>
      {out ? (
        <Avatar address={item.recipient} size={34} />
      ) : (
        <span className="act-in">
          <ArrowDownLeft className="i" aria-hidden="true" />
        </span>
      )}
      <span className="act-who">
        <b>
          <span>
            {out ? (
              <>
                Paid <span className="act-addr">{short(item.recipient)}</span>
              </>
            ) : item.invoice ? (
              `Got paid for ${item.invoice.title}`
            ) : (
              "Got paid"
            )}
          </span>
          <ChainTag chain={item.chain?.key ?? "base-sepolia"} label={(item.chain?.name ?? "Base Sepolia").replace(/ Sepolia$/, "")} />
        </b>
        <small>
          {when}, {note(item)}
        </small>
      </span>
      <span className="act-amt">
        <b className={out ? undefined : "plus"}>
          {value === null ? "…" : `${out ? "−" : "+"}${money(value)}`}
          <span className="sr-only"> USDC</span>
        </b>
        <TransferPill state={item.state} direction={item.direction} />
      </span>
    </>
  );
}

/** The burn left the vault, which is all its event proves. The app didn't follow the mint. */
function PayoutBody({ item }: { item: PayoutActivity }): ReactNode {
  const when = useWhen(item.createdAt);
  return (
    <>
      <Avatar address={item.recipient} size={34} />
      <span className="act-who">
        <b>
          <span>
            Paid <span className="act-addr">{short(item.recipient)}</span>
          </span>
          {item.chain && <ChainTag chain={item.chain.key} label={item.chain.name.replace(/ Sepolia$/, "")} />}
        </b>
        <small>
          {when}, {OUTSIDE}
        </small>
      </span>
      <span className="act-amt">
        <b>
          −{money(item.sent)}
          <span className="sr-only"> USDC</span>
        </b>
        <Pill tone="done" icon={Send}>
          Sent
        </Pill>
      </span>
    </>
  );
}

function RefusalBody({ item }: { item: RefusalActivity }): ReactNode {
  const when = useWhen(item.createdAt);
  const signer = item.byOwner ? (
    "signed by the owner"
  ) : (
    <>
      signed by <span className="act-addr">{short(item.signer)}</span>, not the owner
    </>
  );
  return (
    <>
      <span className="act-refused">
        <ShieldX className="i" aria-hidden="true" />
      </span>
      <span className="act-who">
        <b>Refused: {CALLS[item.call] ?? item.call}</b>
        <small>
          {when}, {OUTSIDE}, <span className="act-signer">{signer}</span>
        </small>
      </span>
      <span className="act-amt">
        <Pill tone="warn" icon={CircleX}>
          Refused
        </Pill>
      </span>
    </>
  );
}

/**
 * One entry in a vault's activity. A payment the app made opens its receipt. Anything the chain
 * shows that the app didn't make opens its transaction on Stellar Expert instead.
 */
export function ActivityRow({ item, linked = true }: { item: ActivityItem; linked?: boolean }): ReactNode {
  if (item.kind === "transfer") {
    const body = <TransferBody item={item} />;
    return linked ? (
      <Link className="act" to={`/app/activity/${item.id}`}>
        {body}
      </Link>
    ) : (
      <div className="act">{body}</div>
    );
  }
  const body = item.kind === "payout" ? <PayoutBody item={item} /> : <RefusalBody item={item} />;
  return linked ? (
    <a className="act" href={item.transaction.url} target="_blank" rel="noreferrer">
      {body}
      <span className="sr-only"> (opens the transaction on Stellar Expert)</span>
    </a>
  ) : (
    <div className="act">{body}</div>
  );
}
