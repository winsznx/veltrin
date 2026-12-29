import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from "react";
import type { Ask } from "../../../../packages/chains/src/asked.ts";
import { DEMO_VAULT as DEFAULT_DEMO_VAULT } from "../../../../packages/chains/src/network.ts";
import { PasskeySheet, type PasskeyRequest } from "../ui/passkey-sheet.tsx";
import { api } from "./api.ts";
import type { PasskeyOwner } from "./passkey.ts";
import type { Passkey } from "./passkey-sign.ts";
import { connectWallet, disconnectWallet, signTransaction, type Wallet } from "./wallet.ts";

/** The funded demo vault on Stellar testnet. Anyone can watch it. Only its owner can sign for it. */
export const DEMO_VAULT = import.meta.env.VITE_DEMO_VAULT ?? DEFAULT_DEMO_VAULT;

type OwnerWallet = Pick<Wallet, "id" | "name" | "icon">;

/** A passkey account has no wallet app: its passkey signs, so it stands in the wallet's place. */
export const PASSKEY_WALLET: OwnerWallet = { id: "passkey", name: "Passkey", icon: "" };

type Stored = { kind: "demo" } | { kind: "owner"; account: string; wallet: OwnerWallet; passkey?: Passkey };

export type Viewer =
  | { kind: "none" }
  | { kind: "demo"; vault: string }
  | { kind: "owner"; account: string; wallet: OwnerWallet; passkey: Passkey | null; vault: string | null; deployed: boolean | null };

interface Session {
  viewer: Viewer;
  /** The vault on screen, or null while an owner's vault is still being looked up or doesn't exist. */
  vault: string | null;
  canSign: boolean;
  /** An owner's vault address is looked up once per account. */
  lookup: { pending: boolean; error: Error | null; retry(): void };
  watchDemo(): void;
  connect(wallet: Wallet): Promise<string>;
  /** Signs in as a passkey account, with the passkey on this device that signs for it. */
  connectPasskey(owner: PasskeyOwner): void;
  disconnect(): Promise<void>;
  sign(transaction: string): Promise<string>;
  /**
   * A passkey account's auth entries for the change `label`, each signed by its passkey once the owner
   * taps to sign, and only once each is one of the calls in `asks`.
   */
  signAuth(auth: readonly string[], label: string, asks: readonly Ask[]): Promise<string[]>;
}

const KEY = "veltrin.session";
const SessionContext = createContext<Session | null>(null);

function load(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

function save(value: Stored | null): void {
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
  } catch (error) {
    console.warn("session not saved", error);
  }
}

export function SessionProvider({ children }: { children: ReactNode }): ReactNode {
  const [stored, setStored] = useState<Stored | null>(load);
  const [request, setRequest] = useState<PasskeyRequest | null>(null);
  const client = useQueryClient();
  const account = stored?.kind === "owner" ? stored.account : null;

  const owned = useQuery({
    queryKey: ["account-vault", account],
    queryFn: () => api.get<{ owner: string; vault: string; deployed: boolean }>(`/accounts/${account}/vault`),
    enabled: account !== null,
    staleTime: 30_000,
  });

  const viewer: Viewer = useMemo(() => {
    if (!stored) return { kind: "none" };
    if (stored.kind === "demo") return { kind: "demo", vault: DEMO_VAULT };
    return { kind: "owner", account: stored.account, wallet: stored.wallet, passkey: stored.passkey ?? null, vault: owned.data?.vault ?? null, deployed: owned.data?.deployed ?? null };
  }, [stored, owned.data]);

  const change = useCallback(
    (next: Stored | null) => {
      save(next);
      setStored(next);
      client.removeQueries({ queryKey: ["vault"] });
    },
    [client],
  );

  const connect = useCallback(
    async (wallet: Wallet) => {
      const address = await connectWallet(wallet.id);
      change({ kind: "owner", account: address, wallet: { id: wallet.id, name: wallet.name, icon: wallet.icon } });
      return address;
    },
    [change],
  );

  const session: Session = useMemo(
    () => ({
      viewer,
      vault: viewer.kind === "demo" ? viewer.vault : viewer.kind === "owner" && viewer.deployed ? viewer.vault : null,
      canSign: viewer.kind === "owner",
      lookup: { pending: account !== null && owned.isPending, error: owned.error, retry: () => void owned.refetch() },
      watchDemo: () => change({ kind: "demo" }),
      connect,
      connectPasskey: ({ account, passkey }) => change({ kind: "owner", account, wallet: PASSKEY_WALLET, passkey }),
      disconnect: async () => {
        await disconnectWallet();
        change(null);
      },
      sign: async (transaction) => {
        if (viewer.kind !== "owner") throw new Error("Connect your own wallet to sign. The demo vault is watch-only.");
        if (viewer.passkey) throw new Error("A passkey account signs calls, not transactions. Reload the page and try again.");
        return signTransaction(viewer.wallet.id, transaction, viewer.account);
      },
      signAuth: async (auth, label, asks) => {
        if (viewer.kind !== "owner" || !viewer.passkey) throw new Error("Only a passkey account signs auth entries. Sign in with your passkey first.");
        const { prepareSigning } = await import("./passkey.ts");
        const signing = await prepareSigning({ account: viewer.account, passkey: viewer.passkey }, auth, asks);
        return new Promise<string[]>((resolve, reject) => setRequest({ label, signing, resolve, reject }));
      },
    }),
    [viewer, connect, change, account, owned],
  );

  return (
    <SessionContext value={session}>
      {children}
      <PasskeySheet request={request} onDone={() => setRequest(null)} />
    </SessionContext>
  );
}

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}
