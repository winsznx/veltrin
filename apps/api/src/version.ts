import { readFileSync } from "node:fs";

/** The commit this API was built from, and its tree, so anyone can match the live API to the repository. */
export interface BuildVersion {
  commit: string | null;
  tree: string | null;
}

const STAMPED = /^([0-9a-f]{40}) ([0-9a-f]{40})\s*$/;

/**
 * Reads build-commit.txt. `git archive` fills it in (.gitattributes marks it export-subst), and the deploy ships
 * an archive, so the live API carries real hashes. Run from a checkout, it still holds the placeholder and says null.
 */
export function readVersion(text: string): BuildVersion {
  const stamped = STAMPED.exec(text);
  return stamped ? { commit: stamped[1]!, tree: stamped[2]! } : { commit: null, tree: null };
}

export function buildVersion(): BuildVersion {
  return readVersion(readFileSync(new URL("../build-commit.txt", import.meta.url), "utf8"));
}
