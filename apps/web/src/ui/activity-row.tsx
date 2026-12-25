import { ArrowDownLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { ActivityItem } from "../lib/api.ts";
import { clock, day, fromUnits, money, short } from "../lib/format.ts";
import { useTimeZone } from "../lib/time-zone.tsx";
import { Avatar } from "./avatar.tsx";
import { ChainTag } from "./brand.tsx";
import { TransferPill } from "./status.tsx";

function note(item: ActivityItem): string {
  if (item.direction === "out") return item.funds === "not_sent" ? "Nothing left the vault" : "From your vault on Stellar";
  if (item.allocation) {
    const repaid = `${money(fromUnits(item.allocation.repaid, 7))} repaid by your rule`;
    return item.paymentsInAllocation > 1 ? `${repaid}, across ${item.paymentsInAllocation} payments` : repaid;
  }
  return item.invoice ? item.invoice.title : item.chain ? `From ${item.chain.name}` : "Income";
}

/** One payment in or out, with who, when, how much and where it stands. */
export function ActivityRow({ item, linked = true }: { item: ActivityItem; linked?: boolean }): ReactNode {
  const timeZone = useTimeZone();
  const out = item.direction === "out";
  const value = item.delivered ?? item.sent;
  const when = Date.now() - Date.parse(item.createdAt) < 20 * 60 * 60 * 1000 ? clock(item.createdAt, timeZone) : day(item.createdAt, timeZone);
  const body = (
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
          {out ? `Paid ${short(item.recipient)}` : item.invoice ? `Got paid for ${item.invoice.title}` : "Got paid"}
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
  return linked ? (
    <Link className="act" to={`/app/activity/${item.id}`}>
      {body}
    </Link>
  ) : (
    <div className="act">{body}</div>
  );
}
