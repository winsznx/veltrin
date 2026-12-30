import { ArrowLeftRight, Coins, Landmark, Repeat, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import type { Plan, PlanKind, Position } from "../../lib/api.ts";
import { money, owed } from "../../lib/format.ts";
import { healthText } from "../../lib/health.ts";
import { Pill } from "../../ui/status.tsx";
import { decimal, floorAt, planDetail, units } from "./pay-plan.ts";
import "../../styles/pay.css";

export const PLAN: Record<PlanKind, { title: string; icon: typeof Wallet }> = {
  cash_and_credit: { title: "Cash first, then credit", icon: Coins },
  credit: { title: "Borrow against what you hold", icon: Landmark },
  cash: { title: "All from cash", icon: Wallet },
  sell: { title: "Sell some of what you hold", icon: ArrowLeftRight },
  sell_and_credit: { title: "Sell half, borrow half", icon: Repeat },
};

export function PlanChoice({ plan, checked, recommended, locked, onPick }: { plan: Plan; checked: boolean; recommended: boolean; locked: boolean; onPick: () => void }): ReactNode {
  const { title, icon: Icon } = PLAN[plan.kind];
  const disabled = !plan.feasible || locked;
  return (
    <button type="button" role="radio" className="choice" aria-checked={checked} aria-disabled={disabled ? true : undefined} onClick={() => !disabled && onPick()}>
      <span className="radio" aria-hidden="true" />
      <span>
        <span className="choice-title">
          <Icon className="i" aria-hidden="true" />
          {title}
          {recommended && plan.feasible && <Pill tone="done">Recommended</Pill>}
          {!plan.feasible && <Pill tone="warn">Can't be used</Pill>}
        </span>
        <small>{planDetail(plan)}</small>
      </span>
      <span className="choice-figs">
        <span>
          Debt <b>{owed(plan.debtAfter)}</b>
        </span>
        <br />
        <span>
          Health <b>{healthText({ health: plan.healthAfter, debt: plan.debtAfter }, "no debt")}</b>
        </span>
      </span>
    </button>
  );
}

export function CreditGauge({ plan, position }: { plan: Plan; position: Position | undefined }): ReactNode {
  const debt = units(plan.debtBefore);
  const borrow = units(plan.borrowed);
  const left = position ? floorAt(units(position.credit) - borrow) : null;
  const columns = [debt, borrow, left ?? 0n].map((value) => `${Math.max(Number(value) / 1e7, 0.001)}fr`).join(" ");
  const times = plan.healthAfter && position ? Number(plan.healthAfter) / Number(position.minHealth) : null;
  return (
    <div className="gauge">
      <div className="gauge-top">
        <b>Credit used by this payment</b>
        <span>
          {plan.healthBefore && plan.healthAfter
            ? `Health ${money(plan.healthBefore)} to ${money(plan.healthAfter)}${times ? `, still ${times.toFixed(1)} times your floor` : ""}`
            : plan.healthAfter
              ? `Health after ${money(plan.healthAfter)}`
              : healthText({ health: plan.healthAfter, debt: plan.debtAfter }, "No debt before or after")}
        </span>
      </div>
      <div
        className="bar"
        style={{ gridTemplateColumns: columns }}
        role="img"
        aria-label={`Debt now ${owed(plan.debtBefore)}, this payment borrows ${owed(plan.borrowed)}${left !== null ? `, credit left ${money(decimal(left))}` : ""} USDC`}
      >
        <span />
        <span />
        <span />
      </div>
      <div className="bar-key">
        <div>
          <b>{owed(plan.debtBefore)}</b>Debt now
        </div>
        <div>
          <b>+{owed(plan.borrowed)}</b>This payment
        </div>
        <div>
          <b>{left !== null ? money(decimal(left)) : "…"}</b>Credit left
        </div>
      </div>
    </div>
  );
}
