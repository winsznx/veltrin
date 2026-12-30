import { api, ApiError } from "../../lib/api.ts";
import type { RecoveryKey } from "../../lib/recovery-key.ts";

const refusedAsDone = (caught: unknown): boolean => caught instanceof ApiError && caught.status === 409;

/** The account's vault when a 409 means the last try landed after all and the chain shows it, or null. */
export async function landedVault(account: string, caught: unknown): Promise<string | null> {
  const found = refusedAsDone(caught) ? await api.get<{ vault: string; deployed: boolean }>(`/accounts/${account}/vault`).catch(() => null) : null;
  return found?.deployed ? found.vault : null;
}

/** The key of the last try, when a 409 means it landed after all and the chain shows it on the account, or null. */
export async function landedKey(sent: RecoveryKey | null, caught: unknown, holds: (key: RecoveryKey) => Promise<boolean>): Promise<RecoveryKey | null> {
  return refusedAsDone(caught) && sent !== null && (await holds(sent).catch(() => false)) ? sent : null;
}
