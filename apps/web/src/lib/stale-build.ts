const RELOADED_FOR = "veltrin.reloaded-for";

export interface StaleBuildRecovery {
  /** Call when a page's code fails to load. Returns whether it is loading the page fresh. */
  failed(target: string): boolean;
  /** Call once a page has loaded cleanly, so a later deploy gets its own fresh load. */
  loaded(): void;
}

/**
 * Every deploy replaces the hashed chunks, so a tab opened before one can't load a page it hasn't visited yet.
 * The fix is a fresh load of the page being opened. It happens once per page: if that page's code is missing
 * from the live build as well, the error screen stays instead of reloading forever.
 */
export function staleBuildRecovery(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  go: (target: string) => void,
): StaleBuildRecovery {
  return {
    failed(target) {
      if (storage.getItem(RELOADED_FOR) === target) return false;
      storage.setItem(RELOADED_FOR, target);
      go(target);
      return true;
    },
    loaded() {
      storage.removeItem(RELOADED_FOR);
    },
  };
}
