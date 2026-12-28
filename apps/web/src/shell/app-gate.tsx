import { Eye, Vault, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, Navigate, useMatches } from "react-router";
import { useSession } from "../lib/session.tsx";
import { EmptyState, ErrorState, Loading, Skeleton } from "../ui/states.tsx";
import { WalletPicker } from "../ui/wallet-picker.tsx";

export interface RouteHandle {
  /** Routes that work before the owner has a vault, like creating one. */
  withoutVault?: boolean;
}

function ConnectFirst(): ReactNode {
  const { watchDemo } = useSession();
  const [picker, setPicker] = useState(false);
  return (
    <>
      <EmptyState
        icon={WalletIcon}
        title="Connect a wallet to see your vault"
        actions={
          <>
            <button type="button" className="btn btn-signal" onClick={() => setPicker(true)}>
              <WalletIcon className="i" aria-hidden="true" />
              Connect wallet
            </button>
            <button type="button" className="btn btn-quiet" onClick={watchDemo}>
              <Eye className="i" aria-hidden="true" />
              Watch the demo vault
            </button>
          </>
        }
      >
        Your vault holds what you pledge and pays out from cash or credit. The demo vault is funded on testnet and anyone can watch it.
      </EmptyState>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </>
  );
}

/** Holds a page's room: a headline, its line and a first card. */
export function PageSkeleton({ label }: { label: string }): ReactNode {
  return (
    <Loading label={label}>
      <div className="gate-skeleton">
        <Skeleton width="62%" height={44} />
        <Skeleton width="40%" height={18} />
        <Skeleton width="100%" height={120} radius={16} />
      </div>
    </Loading>
  );
}

/** Decides what an app route can show before it renders: connect, look up the vault, or create it. */
export function AppGate({ children }: { children: ReactNode }): ReactNode {
  const { viewer, lookup } = useSession();
  const matches = useMatches();
  const withoutVault = matches.some((match) => (match.handle as RouteHandle | undefined)?.withoutVault);

  if (viewer.kind === "none") return withoutVault ? children : <ConnectFirst />;
  if (viewer.kind === "demo") return children;
  if (lookup.error) return <ErrorState title="Your vault couldn't be looked up" error={lookup.error} retry={lookup.retry} />;
  if (lookup.pending) return <PageSkeleton label="Looking up your vault" />;
  if (!viewer.deployed && !withoutVault) return <Navigate to="/app/vault/new" replace />;
  return children;
}

export function NoVaultYet(): ReactNode {
  return (
    <EmptyState
      icon={Vault}
      title="You don't have a vault yet"
      actions={
        <Link className="btn btn-signal" to="/app/vault/new">
          Create your vault
        </Link>
      }
    >
      One transaction creates it. Its address follows from your account, so it is always the same vault.
    </EmptyState>
  );
}
