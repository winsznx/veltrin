/**
 * The repository, once it's public. Until the build sets VITE_REPO_PUBLIC=true nothing links to it,
 * since every link would 404, and evidence files are served from this site instead.
 */
export const REPO_URL: string | null = import.meta.env.VITE_REPO_PUBLIC === "true" ? "https://github.com/winsznx/veltrin" : null;

/** Where to read one evidence file: in the repository when it's public, else the copy this site serves. */
export function evidenceUrl(path: string): string {
  return REPO_URL ? `${REPO_URL}/blob/main/evidence/${path}` : `/records/${path}`;
}
