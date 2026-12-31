import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Ban, CircleCheck, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { listWallets } from "../../lib/wallet.ts";
import { evidenceUrl } from "../../lib/repo.ts";
import { reachOf, TESTED_WALLETS } from "../../lib/wallet-list.ts";
import { listedWalletName } from "../../lib/wallet-name.ts";
import { ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";
import "../../styles/entry.css";

const USES = [
  { used: true, title: "Your address", body: "To find your vault, which follows from your account." },
  { used: true, title: "Signing a transaction", body: "Only ones Veltrin built and showed you first, for testnet. It relays exactly what you signed and nothing else." },
  { used: false, title: "Signing auth entries", body: "Not used. Nothing is authorised to run later on your behalf." },
  { used: false, title: "Signing messages", body: "Not used. Connecting isn't a login and keeps no session on a server." },
  { used: false, title: "Your seed phrase or keys", body: "Never asked for, never stored." },
] as const;

function Checked({ walletId }: { walletId: string }): ReactNode {
  const record = TESTED_WALLETS[walletId];
  if (!record)
    return (
      <Pill tone="split" icon={Ban}>
        Not tested here
      </Pill>
    );
  return (
    <span className="actions">
      <Pill tone="done" icon={CircleCheck}>
        Tested
      </Pill>
      <a className="link" href={evidenceUrl(record)}>
        Record
      </a>
    </span>
  );
}

function Matrix(): ReactNode {
  const wallets = useQuery({ queryKey: ["wallets"], queryFn: listWallets, staleTime: 60_000 });
  if (wallets.isError) return <ErrorState title="Wallets didn't load" error={wallets.error} retry={() => void wallets.refetch()} />;
  if (!wallets.data)
    return (
      <Loading label="Looking for wallets in this browser">
        <div className="matrix-skeleton">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <Skeleton key={row} width="100%" height={52} radius={10} />
          ))}
        </div>
      </Loading>
    );
  return (
    <div className="table-scroll">
      <table className="table matrix">
        <caption className="sr-only">Stellar wallets and what Veltrin can do with each</caption>
        <thead>
          <tr>
            <th scope="col">Wallet</th>
            <th scope="col">In this browser</th>
            <th scope="col">Signs transactions</th>
            <th scope="col">Checked by Veltrin</th>
          </tr>
        </thead>
        <tbody>
          {wallets.data.map((wallet) => (
            <tr key={wallet.id}>
              <th scope="row">
                <span className="matrix-wallet">
                  <img src={wallet.icon} alt="" width={24} height={24} />
                  {listedWalletName(wallet)}
                </span>
              </th>
              <td data-label="In this browser">
                {reachOf(wallet) === "detected" && <Pill tone="done">Detected</Pill>}
                {reachOf(wallet) === "web" && <Pill tone="split" icon={ArrowUpRight}>Opens its own site</Pill>}
                {reachOf(wallet) === "missing" && (
                  <a className="link" href={wallet.url} target="_blank" rel="noreferrer">
                    Install
                    <ArrowUpRight className="i" aria-hidden="true" />
                  </a>
                )}
              </td>
              <td data-label="Signs transactions">Through Stellar Wallets Kit</td>
              <td data-label="Checked by Veltrin">
                <Checked walletId={wallet.id} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Connect(): ReactNode {
  const [picker, setPicker] = useState(false);
  return (
    <div className="entry">
      <section className="public-head">
        <p className="label">Wallets</p>
        <h1>Connect a Stellar wallet.</h1>
        <p>Veltrin lists 12 of the 19 wallets Stellar Wallets Kit has and looks for them in this browser. LOBSTR and xBull are left out because their packages are GPL-3.0 and AGPL-3.0, which can't ship in Veltrin's Apache-2.0 app, MetaMask because it signs only on Stellar's mainnet, and HOT Wallet, Ledger, Trezor and WalletConnect because they need setup this build doesn't have. A wallet marked not tested may well work. It just hasn't been run through Veltrin's checks yet.</p>
        <div className="entry-head-actions">
          <button type="button" className="btn btn-signal btn-lg" onClick={() => setPicker(true)}>
            <WalletIcon className="i" aria-hidden="true" />
            Connect wallet
          </button>
          <Link className="btn btn-quiet btn-lg" to="/demo">
            Watch the demo instead
          </Link>
        </div>
      </section>
      <section className="entry-uses" aria-labelledby="uses-title">
        <h2 id="uses-title">What Veltrin asks a wallet for</h2>
        <ul>
          {USES.map(({ used, title, body }) => (
            <li key={title} className={used ? "is-used" : "is-unused"}>
              {used ? <CircleCheck className="i" aria-hidden="true" /> : <Ban className="i" aria-hidden="true" />}
              <div>
                <b>
                  {title}
                  <span className="sr-only">{used ? ", used" : ", not used"}</span>
                </b>
                <p>{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="entry-matrix" aria-labelledby="matrix-title">
        <h2 id="matrix-title">Wallets</h2>
        <Matrix />
        <p className="hint entry-note">Paying an invoice on Base uses your own Base wallet in the browser, such as MetaMask or Coinbase Wallet, on the checkout page.</p>
      </section>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </div>
  );
}
