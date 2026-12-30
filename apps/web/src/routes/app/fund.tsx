import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ChevronRight, CircleCheck, Coins, ExternalLink, Eye, Info, KeyRound, LoaderCircle, Wallet, type LucideIcon } from "lucide-react";
import QRCode from "qrcode";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { STEP_LABEL, useSignedAction } from "../../lib/actions.ts";
import { api, type Prepared, type StarterStatus } from "../../lib/api.ts";
import { askOf, type VaultRequest } from "../../lib/asks.ts";
import { compare, isPositive, money, short } from "../../lib/format.ts";
import { refusedByLiquidation } from "../../lib/liquidation.ts";
import { usePosition, useStarter } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { starterCopy, type StarterCopy } from "../../lib/starter.ts";
import { useTheme } from "../../lib/theme.ts";
import { Logo } from "../../ui/brand.tsx";
import { CopyButton, stellarExpert } from "../../ui/copy.tsx";
import { ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import "../../styles/manage.css";

const DECIMAL = /^\d+(\.\d{1,7})?$/;

/** Reads a typed amount the way the vault will: up to seven decimals, above zero, within what is there. */
export function readAmount(text: string, max: string | null, unit: string): { value: string } | { error: string } {
  const value = text.trim().replace(/,/g, "");
  if (value === "") return { error: "Enter an amount." };
  if (!DECIMAL.test(value)) return { error: "Use a number with up to 7 decimal places, like 25 or 12.5." };
  if (!isPositive(value)) return { error: "The amount has to be above zero." };
  if (max !== null && compare(value, max) > 0) return { error: `That's more than the ${money(max)} ${unit} available.` };
  return { value };
}

export function WatchOnly(): ReactNode {
  return (
    <p className="watch-note">
      <Eye className="i" aria-hidden="true" />
      The demo vault is watch-only. Connect your own wallet to sign.
    </p>
  );
}

interface ActionFormProps {
  vault: string;
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  unit: "XLM" | "USDC";
  /** What can be moved at most, or null when the vault can't tell, like a wallet balance. */
  max: string | null;
  showMax?: (value: string) => string;
  submit: string;
  body: (amount: string) => VaultRequest;
  /** Why the form can't be used right now, shown instead of the input. */
  unavailable?: string | null;
  warn?: (amount: string) => ReactNode;
}

/** One owner action on an amount: typed, checked, built by the API, signed in the wallet and relayed. */
export function ActionForm({ vault, icon: Icon, title, children, unit, max, showMax = money, submit, body, unavailable = null, warn }: ActionFormProps): ReactNode {
  const { canSign } = useSession();
  const signed = useSignedAction();
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  const reading = readAmount(text, max, unit);
  const invalid = touched && "error" in reading;
  const busy = signed.step === "preparing" || signed.step === "signing" || signed.step === "sending";
  const warning = "value" in reading && warn ? warn(reading.value) : null;

  const send = () => {
    setTouched(true);
    if (!("value" in reading)) return;
    const request = body(reading.value);
    void signed.run(() => api.post<Prepared>(`/vaults/${vault}/transactions`, request), [askOf(vault, request)]).then((relayed) => {
      if (relayed) {
        setText("");
        setTouched(false);
      }
    });
  };

  return (
    <section className="card card-pad action-card" aria-labelledby={`${id}-title`}>
      <div className="action-head">
        <span className="action-icon">
          <Icon className="i" aria-hidden="true" />
        </span>
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          <p>{children}</p>
        </div>
      </div>
      {unavailable ? (
        <p className="hint action-unavailable">
          <Info className="i" aria-hidden="true" />
          {unavailable}
        </p>
      ) : (
        <form
          className="action-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <div className="field">
            <div className="label">
              <label htmlFor={`${id}-amount`}>Amount</label>
              {max !== null && (
                <button type="button" className="max-btn" onClick={() => setText(max)} disabled={!canSign || busy}>
                  Up to {showMax(max)} {unit}
                </button>
              )}
            </div>
            <div className="input-wrap">
              <input
                id={`${id}-amount`}
                className="input"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={text}
                onChange={(event) => setText(event.target.value)}
                onBlur={() => setTouched(text !== "")}
                aria-invalid={invalid}
                aria-describedby={invalid ? `${id}-error` : undefined}
                disabled={!canSign || busy}
              />
              <span className="unit">
                <Logo name={unit === "XLM" ? "xlm" : "usdc"} size={16} decorative />
                {unit}
              </span>
            </div>
            {invalid && "error" in reading && (
              <p id={`${id}-error`} className="error-text">
                {reading.error}
              </p>
            )}
          </div>
          {warning}
          <div className="form-actions">
            <button type="submit" className="btn btn-signal" disabled={!canSign || busy}>
              {busy && <LoaderCircle className="i spin" aria-hidden="true" />}
              {busy ? STEP_LABEL[signed.step] : submit}
            </button>
            {!canSign && <WatchOnly />}
          </div>
          <div aria-live="polite">
            {signed.step === "failed" && signed.error && <InlineError>{signed.error}</InlineError>}
            {signed.step === "done" && signed.result && (
              <div className={`notice ${signed.result.confirmed ? "notice-done" : "notice-info"}`}>
                <CircleCheck className="i" aria-hidden="true" />
                <div>
                  <b>{signed.result.confirmed ? `${signed.result.label}: done.` : `${signed.result.label}: sent, waiting for the ledger.`}</b>
                  <p>
                    <a className="link" href={stellarExpert("tx", signed.result.hash)} target="_blank" rel="noreferrer">
                      Transaction {short(signed.result.hash, 6, 4)}
                      <ExternalLink className="i" aria-hidden="true" />
                    </a>
                  </p>
                </div>
              </div>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

/** The vault's own address, for anyone who wants to check it or send from a contract-aware wallet. */
export function DepositAddress({ vault }: { vault: string }): ReactNode {
  const theme = useTheme();
  const qr = useQuery({
    queryKey: ["qr", vault, theme],
    queryFn: () =>
      QRCode.toDataURL(vault, {
        margin: 1,
        width: 360,
        errorCorrectionLevel: "M",
        color: theme === "dark" ? { dark: "#F2F4F8", light: "#151922" } : { dark: "#0D1017", light: "#FFFFFF" },
      }),
    staleTime: Infinity,
  });
  return (
    <aside className="aside-card deposit">
      <h2>Your vault on Stellar</h2>
      <div className="deposit-qr">{qr.data ? <img src={qr.data} alt={`QR code of the vault address ${vault}`} width={180} height={180} /> : <Skeleton width={180} height={180} radius={12} />}</div>
      <div className="deposit-address">
        <code>{vault}</code>
        <CopyButton value={vault} label="Copy vault address" />
      </div>
      <a className="link" href={stellarExpert("contract", vault)} target="_blank" rel="noreferrer">
        See it on stellar.expert
        <ExternalLink className="i" aria-hidden="true" />
      </a>
      <p className="hint deposit-note">
        <Info className="i" aria-hidden="true" />
        <span>This is a contract address. Only a wallet that can send to contracts can pay it directly, so use the buttons here: they move funds through the vault and count them right away.</span>
      </p>
    </aside>
  );
}

/** A passkey account starts empty, and the buttons here move funds from it, so it says where its own address is. */
const STARTER_ICON: Record<StarterCopy["tone"], ReactNode> = {
  sent: <CircleCheck className="i" aria-hidden="true" />,
  sending: <LoaderCircle className="i spin" aria-hidden="true" />,
  empty: <KeyRound className="i" aria-hidden="true" />,
};

/** The passkey account's first XLM from Veltrin, if it was sent, and the address anyone can fund it at. */
function PasskeyAccountFunds({ account }: { account: string }): ReactNode {
  const starter = useStarter(account);
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = starterCopy(starter.data);
  const tx = starter.data?.sent?.tx ?? null;

  const ask = (): void => {
    setAsking(true);
    setError(null);
    api.post<StarterStatus>(`/accounts/${account}/starter`).then(
      (answer) => {
        client.setQueryData(["starter", account], answer);
        setAsking(false);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : String(caught));
        setAsking(false);
        void starter.refetch();
      },
    );
  };

  return (
    <section className="card card-pad passkey-funds" aria-labelledby="passkey-funds">
      <h2 id="passkey-funds">
        {STARTER_ICON[copy.tone]}
        {copy.title}
      </h2>
      <p>{copy.body}</p>
      {tx && (
        <a className="link" href={stellarExpert("tx", tx)} target="_blank" rel="noreferrer">
          See the transfer {short(tx, 6, 4)} on stellar.expert
          <ExternalLink className="i" aria-hidden="true" />
        </a>
      )}
      {copy.canAsk && (
        <button type="button" className="btn btn-signal" onClick={ask} disabled={asking}>
          {asking ? <LoaderCircle className="i spin" aria-hidden="true" /> : <Coins className="i" aria-hidden="true" />}
          Get {starter.data?.amount} testnet XLM from Veltrin
        </button>
      )}
      {error && <InlineError>{error}</InlineError>}
      <div className="deposit-address">
        <code>{account}</code>
        <CopyButton value={account} label="Copy account address" />
      </div>
      <a className="link" href={stellarExpert("contract", account)} target="_blank" rel="noreferrer">
        See what it holds on stellar.expert
        <ExternalLink className="i" aria-hidden="true" />
      </a>
    </section>
  );
}

function FundSkeleton(): ReactNode {
  return (
    <Loading label="Reading your vault">
      <section className="page-head">
        <div>
          <Skeleton width="54%" height={44} />
          <Skeleton width="70%" height={18} style={{ marginTop: 14 }} />
        </div>
      </section>
      <div className="two-col">
        <div className="stack">
          <Skeleton width="100%" height={230} radius={16} />
          <Skeleton width="100%" height={230} radius={16} />
        </div>
        <Skeleton width="100%" height={420} radius={18} />
      </div>
    </Loading>
  );
}

export function Fund(): ReactNode {
  const { vault, viewer } = useSession();
  const passkey = viewer.kind === "owner" && viewer.passkey !== null;
  const position = usePosition(vault);
  if (position.isError) return <ErrorState title="Your vault didn't load" error={position.error} retry={() => void position.refetch()} />;
  if (!vault || !position.data) return <FundSkeleton />;
  const xlm = position.data.collateral.find(({ symbol }) => symbol === "XLM");
  return (
    <div className="manage">
      <section className="page-head">
        <div>
          <h1>Add funds to your vault.</h1>
          <p>
            XLM you add is pledged as collateral, so you can pay from credit and keep it. USDC you add is cash, spent first when you pay.
            {xlm && isPositive(xlm.amount) && ` You hold ${money(xlm.amount)} XLM and ${money(position.data.cash)} USDC in cash now.`}
          </p>
        </div>
      </section>
      <div className="two-col">
        <div className="stack">
          {passkey && viewer.kind === "owner" && <PasskeyAccountFunds account={viewer.account} />}
          <ActionForm vault={vault} icon={Coins} title="Add XLM as collateral" unit="XLM" max={null} submit="Add XLM" unavailable={refusedByLiquidation(position.data)} body={(amount) => ({ action: "deposit", asset: "XLM", amount })}>
            It goes into the Blend pool in your vault's name and raises what you can borrow. It stays yours, and you can take it back while health allows.
          </ActionForm>
          <ActionForm vault={vault} icon={Wallet} title="Add USDC as cash" unit="USDC" max={null} submit="Add USDC" body={(amount) => ({ action: "add_cash", amount })}>
            It moves from your {passkey ? "account" : "wallet"} into the vault. Payments use cash before credit, so you borrow less.
          </ActionForm>
          <Link className="card card-pad from-base" to="/app/receive">
            <span className="action-icon">
              <ArrowDownLeft className="i" aria-hidden="true" />
            </span>
            <span>
              <b>Get paid in USDC</b>
              <small>Send an invoice that anyone can pay from Base, Arbitrum, Ethereum or Polygon. It lands here and splits by your rule.</small>
            </span>
            <ChevronRight className="i" aria-hidden="true" />
          </Link>
        </div>
        <DepositAddress vault={vault} />
      </div>
    </div>
  );
}
