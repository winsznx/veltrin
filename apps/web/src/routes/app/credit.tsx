import { ArrowUpFromLine, Banknote, CirclePlus, Coins, Gauge, Info, Landmark, PiggyBank, ShieldCheck, Vault } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Position } from "../../lib/api.ts";
import { amount, compare, isPositive, money, owed, yearly } from "../../lib/format.ts";
import { fallToFloor } from "../../lib/health.ts";
import { refusedByLiquidation } from "../../lib/liquidation.ts";
import { usePosition } from "../../lib/queries.ts";
import { repayRequest } from "../../lib/repay.ts";
import { repaysDebt } from "../../lib/split.ts";
import { useSession } from "../../lib/session.tsx";
import { Logo, Usdc } from "../../ui/brand.tsx";
import { CreditPauseNotice } from "../../ui/credit-pause-notice.tsx";
import { LiquidationNotice } from "../../ui/liquidation-notice.tsx";
import { EmptyState, ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { ActionForm } from "./fund.tsx";
import "../../styles/manage.css";

function minutes(seconds: number | null): string {
  if (seconds === null) return "no reading";
  if (seconds < 90) return `${seconds} s old`;
  return `${Math.round(seconds / 60)} min old`;
}

function HealthGauge({ position }: { position: Position }): ReactNode {
  const health = position.health === null ? null : Number(position.health);
  const floor = Number(position.minHealth);
  const fall = fallToFloor(position.health, position.minHealth);
  // The scale stops at four times the floor, so the floor marker stays put and a very healthy vault reads as a full bar.
  const top = floor * 4;
  const tone = health === null ? null : health >= floor * 2 ? "done" : "warn";
  const at = (value: number) => `${Math.min(100, (value / top) * 100)}%`;
  return (
    <section className="card card-pad health">
      <div className="health-top">
        <div>
          <h2>Health</h2>
          <p>{health === null ? (isPositive(position.debt) ? "The pool has no XLM price right now, so health can't be measured. Repaying, adding XLM and withdrawing cash still work." : "No debt, so nothing can be liquidated.") : `${money(position.health ?? "0")}, with your floor at ${money(position.minHealth)}. The pool's own limit is 1.00.`}</p>
        </div>
        {health !== null && (tone === "done" ? <Pill tone="done">Well above your floor</Pill> : health >= floor ? <Pill tone="warn">Close to your floor</Pill> : <Pill tone="warn">Under your floor</Pill>)}
      </div>
      {health !== null && (
        <>
          <div className="health-track" role="img" aria-label={`Health ${money(position.health ?? "0")} against a floor of ${money(position.minHealth)}`}>
            <span className="health-fill" data-tone={tone} style={{ width: at(health) }} />
            <span className="health-floor" style={{ left: at(floor) }} />
          </div>
          <div className="health-key">
            <span style={{ left: at(floor) }} className="health-key-floor">
              {money(position.minHealth)} floor
            </span>
          </div>
        </>
      )}
      {fall !== null && isPositive(position.debt) && (
        <p className="stress">
          <ShieldCheck className="i" aria-hidden="true" />
          <span>
            XLM can fall <b>{fall.toFixed(1)}%</b> before health reaches your floor, if the debt stays at {owed(position.debt)} USDC.
          </span>
        </p>
      )}
    </section>
  );
}

function Collateral({ position }: { position: Position }): ReactNode {
  const feeds = new Map(position.prices.assets.map((check) => [check.asset, check]));
  return (
    <section className="card collateral">
      <div className="section-head collateral-head">
        <h2>Collateral</h2>
        {position.prices.ok ? <Pill tone="done">Prices agree</Pill> : <Pill tone="warn">Prices need a look</Pill>}
      </div>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col" className="r">
                Amount
              </th>
              <th scope="col" className="r">
                Price
              </th>
              <th scope="col" className="r">
                Value
              </th>
              <th scope="col">Price checks</th>
            </tr>
          </thead>
          <tbody>
            {position.collateral.map((holding) => {
              const check = feeds.get(holding.asset);
              return (
                <tr key={holding.asset}>
                  <td>
                    <span className="asset">
                      <Logo name="xlm" size={20} decorative />
                      {holding.symbol}
                    </span>
                  </td>
                  <td className="r" data-label="Amount">{amount(holding.amount)}</td>
                  <td className="r" data-label="Price">{holding.price === null ? "No price" : money(holding.price, 4)}</td>
                  <td className="r" data-label="Value">{holding.value === null ? "Unknown" : `${money(holding.value)} USD`}</td>
                  <td data-label="Price checks">
                    <ul className="feeds">
                      <li>Blend pool, {minutes(check?.poolAgeSeconds ?? null)}</li>
                      {check?.feeds.map((feed) => (
                        <li key={feed.source}>
                          {feed.source}, {feed.gapBps === null ? "no price" : `${(Math.abs(feed.gapBps) / 100).toFixed(2)}% apart`}, {minutes(feed.ageSeconds)}
                          {!feed.fresh && <span className="feed-stale"> (stale)</span>}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint collateral-note">{position.collateralValue !== null && `Total ${money(position.collateralValue)} USD. `}Credit is set by the pool's price, and every quote checks it against RedStone first.</p>
    </section>
  );
}

function healthAfterWithdraw(position: Position, withdraw: string): number | null {
  const xlm = position.collateral.find(({ symbol }) => symbol === "XLM");
  if (!xlm || position.health === null || !isPositive(xlm.amount)) return null;
  return Number(position.health) * (1 - Number(withdraw) / Number(xlm.amount));
}

function CreditSkeleton(): ReactNode {
  return (
    <Loading label="Reading your credit">
      <section className="page-head">
        <div>
          <Skeleton width="60%" height={44} />
          <Skeleton width="44%" height={18} style={{ marginTop: 14 }} />
        </div>
      </section>
      <div className="credit-stats">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} width="100%" height={104} radius={16} />
        ))}
      </div>
      <Skeleton width="100%" height={170} radius={16} style={{ marginTop: 20 }} />
    </Loading>
  );
}

export function Credit(): ReactNode {
  const { vault } = useSession();
  const position = usePosition(vault);
  if (position.isError) return <ErrorState title="Your credit didn't load" error={position.error} retry={() => void position.refetch()} />;
  if (!vault || !position.data) return <CreditSkeleton />;
  const p = position.data;
  const xlm = p.collateral.find(({ symbol }) => symbol === "XLM");
  const pledged = xlm !== undefined && isPositive(xlm.amount);
  const inDebt = isPositive(p.debt);
  const paused = p.creditBlockers.length > 0;

  if (!pledged && !inDebt) {
    return (
      <div className="manage">
        <EmptyState
          icon={Vault}
          title="Nothing pledged, nothing borrowed"
          actions={
            <Link className="btn btn-signal" to="/app/fund">
              <CirclePlus className="i" aria-hidden="true" />
              Add XLM
            </Link>
          }
        >
          Add XLM and the vault can pay a bill by selling some of it, borrowing against it, or both, so you keep what you meant to hold. Debt and health show up here once you borrow, and your next payment in repays it.
        </EmptyState>
      </div>
    );
  }

  const repayMax = compare(p.cash, p.debt) < 0 ? p.cash : p.debt;
  const repaysFromIncome = repaysDebt(p.rule);
  return (
    <div className="manage">
      <section className="page-head">
        <div>
          <h1>{inDebt ? `You owe ${owed(p.debt)} USDC at ${yearly(p.borrowRateYearly)} a year.` : paused ? "You owe nothing. New credit is paused for now." : "You owe nothing. Your credit is ready."}</h1>
          <p>
            {p.liquidating
              ? "The pool takes no repayment while a liquidation runs. The notice below says what still works."
              : inDebt
                ? repaysFromIncome
                  ? "Income repays it by your rule, and you can repay from cash at any time."
                  : "No rule repays it from income yet. You can repay from cash at any time, or set a rule under Rules."
                : paused
                  ? "The notice below says why. Paying from cash still works."
                  : p.creditLimitedBy === "pool"
                    ? `You can borrow up to ${money(p.credit)} USDC now. That's all the Blend pool has left to lend, and what you hold would cover more.`
                    : `You can borrow up to ${money(p.credit)} USDC against what you hold, with health kept above ${money(p.minHealth)}.`}
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-quiet" to="/app/fund">
            <CirclePlus className="i" aria-hidden="true" />
            Add funds
          </Link>
        </div>
      </section>
      <dl className="credit-stats">
        <div className="card credit-stat">
          <dt>
            <Landmark className="i" aria-hidden="true" />
            Total debt
          </dt>
          <dd>
            {owed(p.debt)}
            <Usdc />
          </dd>
        </div>
        <div className="card credit-stat key">
          <dt>
            <Gauge className="i" aria-hidden="true" />
            Available credit
          </dt>
          <dd>
            {paused ? (
              "Paused"
            ) : (
              <>
                {money(p.credit)}
                <Usdc />
              </>
            )}
          </dd>
        </div>
        <div className="card credit-stat">
          <dt>
            <Banknote className="i" aria-hidden="true" />
            Cash
          </dt>
          <dd>
            {money(p.cash)}
            <Usdc />
          </dd>
        </div>
        <div className="card credit-stat">
          <dt>
            <PiggyBank className="i" aria-hidden="true" />
            Reserve
          </dt>
          <dd>
            {money(p.reserve)}
            <Usdc />
          </dd>
        </div>
      </dl>
      <p className="hint credit-blockers">
        <Info className="i" aria-hidden="true" />
        <span>
          The Blend pool has {money(p.poolFree)} USDC left to lend, shared by every vault on it.
          {pledged && !paused && p.creditLimitedBy === "pool" && " That's what limits your credit now, before your collateral does. It grows when someone repays or supplies USDC."}
        </span>
      </p>
      <LiquidationNotice position={p} className="credit-blockers" />
      {!p.liquidating && <CreditPauseNotice prices={p.prices} className="credit-blockers" />}
      <HealthGauge position={p} />
      {pledged && <Collateral position={p} />}
      <h2 className="manage-subhead">Move money</h2>
      <div className="action-grid">
        <ActionForm
          vault={vault}
          icon={Landmark}
          title="Repay debt"
          unit="USDC"
          max={inDebt && isPositive(p.cash) ? repayMax : null}
          showMax={repayMax === p.debt ? owed : money}
          submit="Repay"
          body={(value) => ({ action: "repay", amount: repayRequest(value, p.debt, p.cash) })}
          warn={(value) => (compare(repayRequest(value, p.debt, p.cash), value) === 0 ? null : <p className="hint">You'll sign for up to {money(repayRequest(value, p.debt, p.cash))} USDC, to cover interest until it lands. The vault pays only what it owes.</p>)}
          unavailable={!inDebt ? "Nothing to repay." : p.liquidating ? refusedByLiquidation(p) : !isPositive(p.cash) ? "There's no cash in the vault to repay with. Add USDC or wait for income." : null}
        >
          Pays the pool from the vault's cash. Health goes up and interest stops on what you repay.
        </ActionForm>
        <ActionForm
          vault={vault}
          icon={ArrowUpFromLine}
          title="Withdraw collateral"
          unit="XLM"
          max={pledged ? xlm.amount : null}
          submit="Withdraw XLM"
          body={(value) => ({ action: "withdraw", asset: "XLM", amount: value })}
          unavailable={!pledged ? "No XLM is pledged." : p.liquidating ? refusedByLiquidation(p) : inDebt && p.health === null ? "The pool has no XLM price right now, so it won't release any while you owe. Repaying in full or waiting for a price opens this again." : null}
          warn={(value) => {
            const after = healthAfterWithdraw(p, value);
            if (after === null) return null;
            const floor = Number(p.minHealth);
            if (after < 1) return <p className="error-text">This would take health to about {after.toFixed(2)}, under the pool's limit. The pool will refuse it.</p>;
            if (after < floor) return <p className="error-text">This would take health to about {after.toFixed(2)}, under your {money(p.minHealth)} floor. Payments from credit would stop.</p>;
            return <p className="hint">Health after: about {after.toFixed(2)}.</p>;
          }}
        >
          Takes XLM out of the pool to your wallet. Less collateral means less credit and lower health.
        </ActionForm>
        <ActionForm
          vault={vault}
          icon={Coins}
          title="Withdraw cash"
          unit="USDC"
          max={isPositive(p.cash) ? p.cash : null}
          submit="Withdraw USDC"
          body={(value) => ({ action: "withdraw_cash", amount: value })}
          unavailable={isPositive(p.cash) ? null : "There's no cash in the vault."}
        >
          Sends USDC from the vault to your wallet. Health doesn't change, but your next payment leans more on credit.
        </ActionForm>
        <ActionForm
          vault={vault}
          icon={PiggyBank}
          title="Move reserve to cash"
          unit="USDC"
          max={isPositive(p.reserve) ? p.reserve : null}
          submit="Move to cash"
          body={(value) => ({ action: "release_reserve", amount: value })}
          unavailable={isPositive(p.reserve) ? null : "The reserve is empty. Your rule fills it from income."}
        >
          Your rule sets part of each payment in aside. Moving it to cash makes it spendable.
        </ActionForm>
      </div>
    </div>
  );
}
