import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { recordedInvoice, roundTrip } from "../../lib/evidence.ts";
import { amount, money, owed, short } from "../../lib/format.ts";
import { usePosition } from "../../lib/queries.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { Avatar } from "../../ui/avatar.tsx";
import { ChainTag, StellarTag } from "../../ui/brand.tsx";
import { Loading, Skeleton } from "../../ui/states.tsx";
import { InvoicePill, TransferPill } from "../../ui/status.tsx";
import { parties } from "./content.ts";
import { MoreLink, SectionHead } from "./parts.tsx";

function Party({ title, body, link, children }: { title: string; body: string; link: { label: string; to: string }; children: ReactNode }): ReactNode {
  return (
    <li className="lp-party">
      <div className="lp-well">{children}</div>
      <h3>{title}</h3>
      <p>{body}</p>
      <MoreLink to={link.to}>{link.label}</MoreLink>
    </li>
  );
}

/** The demo vault as it stands now, read from the API. */
function LiveVault(): ReactNode {
  const position = usePosition(DEMO_VAULT);
  const held = position.data?.collateral[0];
  return (
    <div className="card lp-frag lp-live">
      <span className="lp-frag-label">
        <StellarTag label="Demo vault" />
        Live
      </span>
      {position.data ? (
        <>
          <p className="lp-frag-head">
            Can pay up to {money(position.data.payUpTo)} USDC now, fee included{held ? `, and keep all ${amount(held.amount)} ${held.symbol}.` : "."}
          </p>
          <dl className="kv">
            <div>
              <dt>Credit</dt>
              <dd>{money(position.data.credit)} USDC</dd>
            </div>
            <div>
              <dt>Debt</dt>
              <dd>{owed(position.data.debt)} USDC</dd>
            </div>
          </dl>
        </>
      ) : position.isError ? (
        <p className="lp-frag-note">{parties.you.failed}</p>
      ) : (
        <Loading label={parties.you.loading}>
          <Skeleton width="88%" height={20} />
          <Skeleton width="60%" height={20} style={{ marginTop: 8 }} />
          <Skeleton width="100%" height={14} style={{ marginTop: 18 }} />
          <Skeleton width="100%" height={14} style={{ marginTop: 10 }} />
        </Loading>
      )}
    </div>
  );
}

export function Parties(): ReactNode {
  const { out } = roundTrip;
  const chain = out.chain ?? { key: "base-sepolia", name: "Base Sepolia" };
  const { invoice } = recordedInvoice;
  return (
    <section className="lp-section lp-band" aria-labelledby="parties">
      <SectionHead id="parties" label={parties.label} title={parties.title} sub={parties.sub} />
      <ul className="lp-parties">
        <Party {...parties.you}>
          <LiveVault />
        </Party>
        <Party {...parties.payee}>
          <div className="card lp-frag lp-payee">
            <Avatar address={out.recipient} size={44} />
            <div>
              <code>{short(out.recipient)}</code>
              <span className="lp-payee-meta">
                <ChainTag chain={chain.key} label={chain.name} />
                {parties.payee.got}
              </span>
            </div>
            <TransferPill state={out.state} direction={out.direction} />
          </div>
        </Party>
        <Party {...parties.payer}>
          <div className="card lp-frag">
            <span className="lp-frag-label">
              <Lock className="i" aria-hidden="true" />
              Checkout
            </span>
            <p className="lp-frag-head">{parties.payer.head}</p>
            <dl className="kv">
              <div>
                <dt>Status</dt>
                <dd>
                  <InvoicePill status={invoice.status} />
                </dd>
              </div>
              <div>
                <dt>Circle fee, at most</dt>
                <dd>{parties.payer.fee}</dd>
              </div>
              <div>
                <dt>{parties.payer.sendLabel}</dt>
                <dd>{parties.payer.send}</dd>
              </div>
            </dl>
          </div>
        </Party>
      </ul>
    </section>
  );
}
