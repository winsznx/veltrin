import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import type { PriceCheck } from "../../lib/api.ts";
import { Pill } from "../../ui/status.tsx";
import { maxGap } from "./pay-plan.ts";

export function PricePill({ prices }: { prices: PriceCheck }): ReactNode {
  if (!prices.ok) return <Pill tone="warn">Prices need a look</Pill>;
  return <Pill tone="done" icon={ShieldCheck}>{`Prices agree within ${(maxGap(prices) / 100).toFixed(2)}%`}</Pill>;
}
