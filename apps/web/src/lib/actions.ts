import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api, type Prepared, type Relayed } from "./api.ts";
import { useSession } from "./session.tsx";

export type Step = "idle" | "preparing" | "signing" | "sending" | "done" | "failed";

export interface SignedAction {
  step: Step;
  error: string | null;
  result: Relayed | null;
  run(prepare: () => Promise<Prepared>): Promise<Relayed | null>;
  reset(): void;
}

/**
 * The owner's path for every vault change: the API builds and simulates the transaction, the wallet
 * signs it, and the API relays exactly that transaction and waits for the ledger.
 */
export function useSignedAction(): SignedAction {
  const { sign } = useSession();
  const client = useQueryClient();
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Relayed | null>(null);

  const run = useCallback(
    async (prepare: () => Promise<Prepared>) => {
      setError(null);
      setResult(null);
      try {
        setStep("preparing");
        const prepared = await prepare();
        setStep("signing");
        const signed = await sign(prepared.transaction);
        setStep("sending");
        const relayed = await api.post<Relayed>("/transactions", { transaction: signed });
        setResult(relayed);
        setStep("done");
        await client.invalidateQueries({ queryKey: ["vault"] });
        await client.invalidateQueries({ queryKey: ["account-vault"] });
        await client.invalidateQueries({ queryKey: ["invoice"] });
        return relayed;
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
        setStep("failed");
        return null;
      }
    },
    [sign, client],
  );

  const reset = useCallback(() => {
    setStep("idle");
    setError(null);
    setResult(null);
  }, []);

  return { step, error, result, run, reset };
}

export const STEP_LABEL: Record<Step, string> = {
  idle: "",
  preparing: "Checking it against the vault",
  signing: "Waiting for your wallet",
  sending: "Sending to Stellar",
  done: "Done",
  failed: "Not sent",
};
