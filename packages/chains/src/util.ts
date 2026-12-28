export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Soroban RPC refuses simulations with this code when its preflight queue is full. */
const PREFLIGHT_BUSY = -32004;

export const isPreflightBusy = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === PREFLIGHT_BUSY;

/** Runs `attempt`, and runs it again after each wait in `waits` while the RPC says its preflight queue is full. */
export async function whilePreflightBusy<T>(attempt: () => Promise<T>, waits: number[] = [300, 900, 2_000], pause = sleep): Promise<T> {
  for (const wait of waits) {
    try {
      return await attempt();
    } catch (error) {
      if (!isPreflightBusy(error)) throw error;
      await pause(wait);
    }
  }
  return attempt();
}

/** The SDK's HTTP client gives up on a request after its timeout with this code. The request may still have been read. */
export const isRequestTimeout = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "ECONNABORTED";

/** A request whose connection dropped before any answer came, as Node's fetch reports it. */
export const isConnectionLost = (error: unknown): boolean => error instanceof Error && error.message === "fetch failed";

/** The SDK turns every failed account lookup, a dropped connection or a lagging RPC node included, into this error. */
export const isAccountMissing = (error: unknown): boolean => error instanceof Error && error.message.startsWith("Account not found:");

/**
 * Runs `attempt`, and runs it again after each wait in `waits` while the RPC says the account doesn't
 * exist. Testnet's public RPC gives that answer for about one lookup in sixty of an account it holds.
 */
export async function whileAccountMissing<T>(attempt: () => Promise<T>, waits: number[] = [300, 900, 2_000], pause = sleep): Promise<T> {
  for (const wait of waits) {
    try {
      return await attempt();
    } catch (error) {
      if (!isAccountMissing(error)) throw error;
      await pause(wait);
    }
  }
  return attempt();
}
