import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Ask } from "../../../../packages/chains/src/asked.ts";
import { api, isForSigners, type ForSigners, type Prepared, type Relayed } from "./api.ts";
import { useSession } from "./session.tsx";

export type Step = "idle" | "preparing" | "signing" | "sending" | "done" | "failed";

export interface SignedAction {
  step: Step;
  error: string | null;
  result: Relayed | null;
  /** Builds, signs and relays one change. A passkey signs it only if it is one of the calls in `asks`. */
  run(prepare: () => Promise<Prepared | ForSigners>, asks: readonly Ask[]): Promise<Relayed | null>;
  reset(): void;
}

/**
 * The owner's path for every vault change: the API builds and simulates the transaction, the wallet
 * signs it, and the API relays exactly that transaction and waits for the ledger. A passkey account
 * gets the call and its auth entries instead: its passkey signs the entries and Veltrin's fee relay
 * sends the call.
 */
export function useSignedAction(): SignedAction {
  const { sign, signAuth } = useSession();
  const client = useQueryClient();
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Relayed | null>(null);

  const run = useCallback(
    async (prepare: () => Promise<Prepared | ForSigners>, asks: readonly Ask[]) => {
      setError(null);
      setResult(null);
      try {
        setStep("preparing");
        const prepared = await prepare();
        setStep("signing");
        let relayed: Relayed;
        if (isForSigners(prepared)) {
          const auth = await signAuth(prepared.auth, prepared.label, asks);
          setStep("sending");
          const { relay } = await import("./passkey.ts");
          relayed = { label: prepared.label, ...(await relay(prepared.func, auth)) };
        } else {
          const signed = await sign(prepared.transaction);
          setStep("sending");
          relayed = await api.post<Relayed>("/transactions", { transaction: signed });
        }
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
    [sign, signAuth, client],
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
  signing: "Waiting for you to sign",
  sending: "Sending to Stellar",
  done: "Done",
  failed: "Not sent",
};
