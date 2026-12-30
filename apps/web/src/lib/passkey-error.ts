import { ApiError } from "./api.ts";

/** A passkey or account step that stopped, worded for the person in front of it. */
export class PasskeyError extends Error {}

export function explain(error: unknown): PasskeyError {
  if (error instanceof PasskeyError) return error;
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "NotAllowedError" || /not allowed|cancel|timed out|abort/i.test(message)) return new PasskeyError("You closed the passkey prompt, or it timed out. Nothing was signed.");
  if (name === "InvalidStateError") return new PasskeyError("This device already has a passkey for this account. Sign in with it instead.");
  if (name === "SecurityError") return new PasskeyError("Passkeys for Veltrin work on veltrin.xyz only. Open the app there and try again.");
  if (name === "NotSupportedError") return new PasskeyError("This browser can't make the kind of passkey the account needs. Try Safari or Chrome.");
  if (error instanceof ApiError) return new PasskeyError(error.message);
  return new PasskeyError(`The passkey step stopped: ${message}`);
}
