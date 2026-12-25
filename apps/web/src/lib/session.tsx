import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from "react";
import { DEMO_VAULT as DEFAULT_DEMO_VAULT } from "../../../../packages/chains/src/network.ts";
import { api } from "./api.ts";
import { connectWallet, disconnectWallet, signTransaction, type Wallet } from "./wallet.ts";

/** The funded demo vault on Stellar testnet. Anyone can watch it. Only its owner can sign for it. */
export const DEMO_VAULT = import.meta.env.VITE_DEMO_VAULT ?? DEFAULT_DEMO_VAULT;

type Stored = { kind: "demo" } | { kind: "owner"; account: string; wallet: Pick<Wallet, "id" | "name" | "icon"> };

export type Viewer =
  | { kind: "none" }
  | { kind: "demo"; vault: string }
  | { kind: "owner"; account: string; wallet: Pick<Wallet, "id" | "name" | "icon">; vault: string | null; deployed: boolean | null };

interface Session {
  viewer: Viewer;
  /** The vault on screen, or null while an owner's vault is still being looked up or doesn't exist. */
  vault: string | null;
  canSign: boolean;
  /** An owner's vault address is looked up once per account. */
  lookup: { pending: boolean; error: Error | null; retry(): void };
  watchDemo(): void;
  connect(wallet: Wallet): Promise<string>;
  disconnect(): Promise<void>;
  sign(transaction: string): Promise<string>;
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
    return { kind: "owner", account: stored.account, wallet: stored.wallet, vault: owned.data?.vault ?? null, deployed: owned.data?.deployed ?? null };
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
      disconnect: async () => {
        await disconnectWallet();
        change(null);
      },
      sign: async (transaction) => {
        if (viewer.kind !== "owner") throw new Error("Connect your own wallet to sign. The demo vault is watch-only.");
        return signTransaction(viewer.wallet.id, transaction, viewer.account);
      },
    }),
    [viewer, connect, change, account, owned],
  );

  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}
