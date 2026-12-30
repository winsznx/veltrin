import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { Compose } from "./pay-compose.tsx";
import { EMPTY, OBJECTIVES, trimZeros, type Draft } from "./pay-draft.ts";
import { Review } from "./pay-review.tsx";
import "../../styles/pay.css";

export function PayNew(): ReactNode {
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const quoteId = params.get("quote");

  if (quoteId)
    return (
      <Review
        id={quoteId}
        onEdit={(quote) => {
          if (quote && draft.recipient === "") {
            setDraft({
              destination: quote.destinationChain,
              recipient: quote.recipient,
              amount: trimZeros(quote.recipientGetsAtLeast),
              allowBorrow: quote.constraints.allowBorrow,
              objective: OBJECTIVES.find(({ id }) => id === quote.constraints.objective)?.id ?? "lowest_cost",
              keepCash: trimZeros(quote.constraints.keepCash),
              minHealth: trimZeros(quote.constraints.minHealth),
            });
          }
          setParams({});
        }}
        onRequote={(quote) => setParams({ quote: quote.id }, { replace: true })}
      />
    );
  return <Compose draft={draft} setDraft={setDraft} onQuote={(quote) => setParams({ quote: quote.id })} />;
}
