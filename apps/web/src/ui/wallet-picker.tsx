import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, Eye, LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useSession } from "../lib/session.tsx";
import { listWallets, type Wallet } from "../lib/wallet.ts";
import { reachOf } from "../lib/wallet-list.ts";
import { listedWalletName } from "../lib/wallet-name.ts";
import { Sheet } from "./sheet.tsx";
import { ErrorState, InlineError, Skeleton } from "./states.tsx";

/** One list of the Stellar wallets that can sign on testnet, those in this browser first. No wallet is assumed. */
export function WalletPicker({ open, onClose, next = "/app" }: { open: boolean; onClose: () => void; next?: string }): ReactNode {
  const { connect, watchDemo } = useSession();
  const navigate = useNavigate();
  const wallets = useQuery({ queryKey: ["wallets"], queryFn: listWallets, enabled: open, staleTime: 60_000 });
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = async (wallet: Wallet) => {
    setPending(wallet.id);
    setError(null);
    try {
      await connect(wallet);
      onClose();
      navigate(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setPending(null);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Connect a Stellar wallet">
      <p>Veltrin reads your address and asks the wallet to sign each change. It never sees your keys. Testnet only.</p>
      {wallets.isPending && (
        <div className="wallets" aria-busy="true">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="wallet-row">
              <Skeleton width={32} height={32} radius={9} />
              <Skeleton width={120} />
            </div>
          ))}
        </div>
      )}
      {wallets.isError && <ErrorState title="Wallets didn't load" error={wallets.error} retry={() => void wallets.refetch()} />}
      {wallets.data && (
        <ul className="wallets">
          {wallets.data.map((wallet) => (
            <li key={wallet.id}>
              {wallet.isAvailable ? (
                <button type="button" className="wallet-row" onClick={() => void pick(wallet)} disabled={pending !== null}>
                  <img src={wallet.icon} alt="" width={32} height={32} />
                  <span className="wallet-name">{listedWalletName(wallet)}</span>
                  <span className="wallet-state">
                    {reachOf(wallet) === "web" && "Opens its site"}
                    {pending === wallet.id ? <LoaderCircle className="i spin" aria-label="Connecting" /> : <ChevronRight className="i" aria-hidden="true" />}
                  </span>
                </button>
              ) : (
                <a className="wallet-row is-missing" href={wallet.url} target="_blank" rel="noreferrer">
                  <img src={wallet.icon} alt="" width={32} height={32} />
                  <span className="wallet-name">{listedWalletName(wallet)}</span>
                  <span className="wallet-state">
                    Install
                    <ArrowUpRight className="i" aria-hidden="true" />
                  </span>
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <InlineError>{error}</InlineError>}
      <button
        type="button"
        className="btn btn-quiet btn-block wallet-demo"
        onClick={() => {
          watchDemo();
          onClose();
          navigate("/app");
        }}
      >
        <Eye className="i" aria-hidden="true" />
        Watch the demo vault instead
      </button>
    </Sheet>
  );
}
