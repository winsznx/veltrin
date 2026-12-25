/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_DEMO_VAULT?: string;
  /** "true" once the repository is public. Until then nothing links to it. */
  readonly VITE_REPO_PUBLIC?: string;
  readonly VITE_SITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
