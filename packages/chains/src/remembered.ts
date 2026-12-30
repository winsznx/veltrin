export interface Terms {
  /** An answer this old is served without asking again. */
  freshMs: number;
  /** When asking fails, the last answer is still served until it is this old. */
  keepMs: number;
  /** How long to leave the source alone after it fails with `error`. */
  pauseMs(error: unknown): number;
}

interface Entry<T> {
  answer?: { value: T; at: number };
  failure?: { error: unknown; until: number };
  asking?: Promise<T>;
}

/**
 * Puts a short memory in front of a rate-limited source. Callers of one key share one request, a
 * recent answer is served again, and a source that fails is left alone for a while, answered for by
 * its last answer if that isn't too old. Keys are kept for the life of the process, so they must come
 * from a fixed set, never from a caller's input.
 */
export function remembered<T>(ask: (key: string) => Promise<T>, { freshMs, keepMs, pauseMs }: Terms, now: () => number = Date.now): (key: string) => Promise<T> {
  const entries = new Map<string, Entry<T>>();

  function fallBack(entry: Entry<T>, error: unknown): T {
    if (entry.answer && now() - entry.answer.at < keepMs) return entry.answer.value;
    throw error;
  }

  async function refresh(key: string, entry: Entry<T>): Promise<T> {
    try {
      const value = await ask(key);
      entry.answer = { value, at: now() };
      entry.failure = undefined;
      return value;
    } catch (error) {
      entry.failure = { error, until: now() + pauseMs(error) };
      return fallBack(entry, error);
    } finally {
      entry.asking = undefined;
    }
  }

  return async (key) => {
    const entry = entries.get(key) ?? {};
    entries.set(key, entry);
    if (entry.answer && now() - entry.answer.at < freshMs) return entry.answer.value;
    if (entry.asking) return entry.asking;
    if (entry.failure && now() < entry.failure.until) return fallBack(entry, entry.failure.error);
    entry.asking = refresh(key, entry);
    return entry.asking;
  };
}
