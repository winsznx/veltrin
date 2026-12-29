import { KeyRound, LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Signing } from "../lib/passkey.ts";
import { Sheet } from "./sheet.tsx";
import { InlineError } from "./states.tsx";

/** A passkey signature someone asked for, waiting for the tap that opens the passkey prompt. */
export interface PasskeyRequest {
  label: string;
  signing: Signing;
  resolve(auth: string[]): void;
  reject(error: Error): void;
}

/**
 * The tap between "this change is ready" and the passkey prompt. Safari opens a passkey prompt only
 * inside a tap, so the change is built first and the button here opens the prompt straight away.
 */
export function PasskeySheet({ request, onDone }: { request: PasskeyRequest | null; onDone: () => void }): ReactNode {
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = (): void => {
    if (!request || signing) return;
    request.reject(new Error("You closed the passkey prompt. Nothing was signed."));
    setError(null);
    onDone();
  };

  const sign = (): void => {
    if (!request) return;
    setSigning(true);
    setError(null);
    request.signing.sign().then(
      (auth) => {
        setSigning(false);
        request.resolve(auth);
        onDone();
      },
      (caught: unknown) => {
        setSigning(false);
        setError(caught instanceof Error ? caught.message : String(caught));
      },
    );
  };

  const count = request?.signing.count ?? 1;
  return (
    <Sheet open={request !== null} onClose={close} title="Sign with your passkey">
      <p>
        <b>{request?.label}</b>. {count > 1 ? `Your passkey signs ${count} parts of it, one prompt each.` : "Your passkey signs it once."} Veltrin's fee relay sends it and pays the network fee.
      </p>
      <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>
      <div className="form-actions">
        <button type="button" className="btn btn-signal" onClick={sign} disabled={signing}>
          {signing ? <LoaderCircle className="i spin" aria-hidden="true" /> : <KeyRound className="i" aria-hidden="true" />}
          {signing ? "Waiting for your passkey" : error ? "Try again" : "Sign with passkey"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={close} disabled={signing}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
