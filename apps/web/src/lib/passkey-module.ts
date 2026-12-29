import { useQuery } from "@tanstack/react-query";

type PasskeyModule = typeof import("./passkey.ts");

/**
 * The passkey code, loaded as soon as a passkey screen opens. A tap must reach the passkey prompt with
 * nothing awaited first, so screens call into this module only once it's here, and wait with the
 * button off until then. It loads once and stays, with the Stellar SDK and smart-account-kit it brings.
 */
export function usePasskeyModule(): PasskeyModule | null {
  const loaded = useQuery({ queryKey: ["passkey-module"], queryFn: () => import("./passkey.ts"), staleTime: Infinity, gcTime: Infinity, structuralSharing: false });
  return loaded.data ?? null;
}
