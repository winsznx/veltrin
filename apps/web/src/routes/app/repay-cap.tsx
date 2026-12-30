import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, ExternalLink, KeyRound, LoaderCircle, PowerOff, RotateCcw, ShieldCheck } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { api, type AccountRule, type AccountRules, type RepayRule, type RuleLimits } from "../../lib/api.ts";
import { repayRuleAsk, ruleRemovalAsk } from "../../lib/asks.ts";
import { ago, day, money, short } from "../../lib/format.ts";
import { useRepayRule } from "../../lib/queries.ts";
import { capProblem, per, repayRulesOnChain } from "../../lib/repay-cap.ts";
import { useSession } from "../../lib/session.tsx";
import { Logo } from "../../ui/brand.tsx";
import { stellarExpert } from "../../ui/copy.tsx";
import { PolicyNote } from "../../ui/policy-note.tsx";
import { Pill } from "../../ui/status.tsx";
import { ErrorState, InlineError, Skeleton } from "../../ui/states.tsx";

type Asked = RepayRule & { func: string; auth: string[] };
/** A change the account signed and the relay sent, kept so a retry finishes it instead of signing again. */
type Sent = { kind: "set"; id: string; hash: string } | { kind: "remove"; id: string | null };

const messageOf = (caught: unknown): string => (caught instanceof Error ? caught.message : String(caught));

async function relayed(func: string, auth: string[]): Promise<string> {
  const { relay } = await import("../../lib/passkey.ts");
  return (await relay(func, auth)).hash;
}

async function ruleIdOf(hash: string): Promise<number> {
  const { addedRule } = await import("../../lib/passkey.ts");
  return addedRule(hash);
}

function useAccountRules(account: string) {
  return useQuery({ queryKey: ["account-rules", account], queryFn: () => api.get<AccountRules>(`/accounts/${account}/rules`), staleTime: 15_000 });
}

/** What the policy contract holds for the rule, read from the chain, beside what Veltrin saved. */
function ChainLimits({ rule, onChain }: { rule: RepayRule; onChain: AccountRule | undefined }): ReactNode {
  if (!onChain?.limits)
    return (
      <p className="notice notice-info">
        <RotateCcw className="i" aria-hidden="true" />
        <span>The chain doesn't show this rule's limits right now. Veltrin turns automatic repayment off for good once the account no longer has the rule.</span>
      </p>
    );
  const limits: RuleLimits = onChain.limits;
  const policy = onChain.policies[0];
  return (
    <dl className="kv repay-kv">
      <div>
        <dt>Cap</dt>
        <dd>
          {money(limits.cap)} USDC {per(limits.periodSeconds)}
        </dd>
      </div>
      <div>
        <dt>Signed by</dt>
        <dd>Veltrin's scheduler key {short(limits.scheduler.publicKey)}</dd>
      </div>
      <div>
        <dt>Can call</dt>
        <dd>repay on your vault {short(limits.vault)}, nothing else</dd>
      </div>
      <div>
        <dt>Last repaid</dt>
        <dd>{limits.lastPaid ? ago(limits.lastPaid) : "Not yet"}</dd>
      </div>
      <div>
        <dt>Account rule</dt>
        <dd>
          #{onChain.id} {onChain.name}
        </dd>
      </div>
      {policy && (
        <div>
          <dt>Policy</dt>
          <dd>
            <a className="link" href={stellarExpert("contract", policy)} target="_blank" rel="noreferrer">
              {short(policy)}
              <ExternalLink className="i" aria-hidden="true" />
            </a>
          </dd>
        </div>
      )}
      {rule.ruleId !== onChain.id && (
        <div>
          <dt>Saved rule id</dt>
          <dd>#{rule.ruleId ?? "none"}</dd>
        </div>
      )}
    </dl>
  );
}

function Repayments({ rule }: { rule: RepayRule }): ReactNode {
  if (rule.repayments.length === 0) return <p className="hint">No repayment yet. The first one goes out once your vault owes the pool and holds USDC cash.</p>;
  return (
    <ul className="repay-list">
      {rule.repayments.slice(0, 5).map((repayment) => (
        <li key={repayment.tx}>
          <span>
            <b>{money(repayment.amount)} USDC</b>
            <small>{day(repayment.sentAt)}</small>
          </span>
          <Pill tone={repayment.status === "landed" ? "done" : repayment.status === "failed" ? "warn" : "split"}>{repayment.status === "landed" ? "Repaid" : repayment.status === "failed" ? "Didn't land" : "Sent"}</Pill>
          <a className="link" href={stellarExpert("tx", repayment.tx)} target="_blank" rel="noreferrer" aria-label={`Transaction ${repayment.tx}`}>
            {short(repayment.tx, 6, 4)}
            <ExternalLink className="i" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

const coverOf = (rule: AccountRule, account: string, vault: string): string => {
  if (rule.context.kind === "default") return "Anything the account does";
  if (rule.context.kind === "other") return "Something this app doesn't read";
  if (rule.context.contract === account) return "Changes to the account itself";
  if (rule.context.contract === vault) return "Calls to your vault";
  return `Calls to ${short(rule.context.contract)}`;
};

const signersOf = (rule: AccountRule): string => {
  const passkeys = rule.signers.filter((signer) => signer.kind === "passkey").length;
  const keys = rule.signers.flatMap((signer) => (signer.kind === "ed25519" ? [`key ${short(signer.publicKey)}`] : []));
  const parts = passkeys === 0 ? keys : [passkeys === 1 ? "1 passkey" : `${passkeys} passkeys`, ...keys];
  return parts.length > 0 ? parts.join(", ") : "Another signer";
};

/** Every rule on the account as the chain holds it now: who signs, for what, and under which limits. */
function AccountRulesList({ account, vault }: { account: string; vault: string }): ReactNode {
  const rules = useAccountRules(account);
  return (
    <section className="card aside-card account-rules" aria-labelledby="account-rules">
      <div className="rule-pause-head">
        <h2 id="account-rules">Your account's rules</h2>
        <Pill tone="split" icon={ShieldCheck}>
          On chain
        </Pill>
      </div>
      <p className="hint">Read from account {short(account)} on Stellar testnet. Each rule says who may sign and for what.</p>
      {rules.isError ? (
        <ErrorState title="The account's rules didn't load" error={rules.error} retry={() => void rules.refetch()} />
      ) : !rules.data ? (
        <Skeleton width="100%" height={140} radius={12} />
      ) : (
        <ol className="account-rule-list">
          {rules.data.rules.map((rule) => (
            <li key={rule.id}>
              <span className="account-rule-id">#{rule.id}</span>
              <span>
                <b>{rule.id === 0 ? "Default rule" : rule.name || "Unnamed rule"}</b>
                <small>{coverOf(rule, account, vault)}</small>
                <small>
                  <KeyRound className="i" aria-hidden="true" />
                  {signersOf(rule)}
                </small>
                {rule.limits && (
                  <small>
                    Up to {money(rule.limits.cap)} USDC {per(rule.limits.periodSeconds)}
                  </small>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      <a className="link" href={stellarExpert("contract", account)} target="_blank" rel="noreferrer">
        See the account on stellar.expert
        <ExternalLink className="i" aria-hidden="true" />
      </a>
    </section>
  );
}

/**
 * Automatic repayment for a passkey account's vault: the owner sets a daily cap, signs the account
 * rule that lets Veltrin's scheduler key call the vault's repay up to it, and can remove that rule in
 * one step. What it shows comes from the chain: the policy's cap, period, key and last repayment.
 */
function RepayCapCard({ account, vault }: { account: string; vault: string }): ReactNode {
  const { signAuth } = useSession();
  const client = useQueryClient();
  const reading = useRepayRule(vault);
  const rules = useAccountRules(account);
  const [cap, setCap] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);

  const refresh = async (): Promise<void> => {
    await Promise.all([client.invalidateQueries({ queryKey: ["vault", vault, "repay-rule"] }), client.invalidateQueries({ queryKey: ["account-rules", account] })]);
  };

  const finish = async (change: Sent): Promise<void> => {
    if (change.kind === "set") await api.post(`/vaults/${vault}/repay-rule/${change.id}/confirm`, { ruleId: await ruleIdOf(change.hash) });
    else if (change.id !== null) await api.post(`/vaults/${vault}/repay-rule/${change.id}/removed`);
    setSent(null);
    await refresh();
  };

  const run = async (start: () => Promise<Sent>): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      const change = sent ?? (await start());
      setSent(change);
      await finish(change);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  };

  const turnOn = (event: FormEvent): void => {
    event.preventDefault();
    setTouched(true);
    if (!sent && capProblem(cap)) return;
    void run(async () => {
      const asked = await api.post<Asked>(`/vaults/${vault}/repay-rule`, { cap: cap.trim() });
      const hash = await relayed(asked.func, await signAuth(asked.auth, `Let Veltrin repay up to ${money(asked.cap)} USDC a day`, [repayRuleAsk(vault, cap)]));
      return { kind: "set", id: asked.id, hash };
    });
  };

  const turnOff = (rule: RepayRule): void => {
    void run(async () => {
      const asked = await api.post<{ func: string; auth: string[] }>(`/vaults/${vault}/repay-rule/remove`);
      await relayed(asked.func, await signAuth(asked.auth, "Turn off automatic repayment", [ruleRemovalAsk(rule.ruleId)]));
      return { kind: "remove", id: rule.id };
    });
  };

  /** Turns off a rule the chain has and Veltrin's record doesn't: a change that landed after this page lost sight of it. */
  const turnOffUnlisted = (ruleId: number): void => {
    void run(async () => {
      const asked = await api.post<{ func: string; auth: string[] }>(`/accounts/${account}/rules/${ruleId}/remove`);
      await relayed(asked.func, await signAuth(asked.auth, "Turn off automatic repayment", [ruleRemovalAsk(ruleId)]));
      return { kind: "remove", id: null };
    });
  };

  if (rules.isError && !rules.data) return <ErrorState title="Your account's rules didn't load, so this can't say whether automatic repayment is on" error={rules.error} retry={() => void rules.refetch()} />;
  if (reading.isError) return <ErrorState title="Automatic repayment didn't load" error={reading.error} retry={() => void reading.refetch()} />;
  if (!reading.data || !rules.data) return <Skeleton width="100%" height={260} radius={16} />;
  const { offered, rule } = reading.data;
  const held = repayRulesOnChain(rules.data.rules, vault);
  const onChain = rule && rule.ruleId !== null ? held.find(({ id }) => id === rule.ruleId) : undefined;
  const unlisted = held.filter(({ id }) => id !== rule?.ruleId);
  const capError = touched ? capProblem(cap) : null;

  return (
    <section className="card card-pad repay-card" aria-labelledby="repay-title">
      <div className="rule-pause-head">
        <h2 id="repay-title">Automatic repayment</h2>
        {rule || held.length > 0 ? (
          <Pill tone="done" icon={CircleCheck}>
            On
          </Pill>
        ) : (
          <Pill tone="split" icon={PowerOff}>
            Off
          </Pill>
        )}
      </div>
      <p className="hint">
        Once a day, Veltrin's scheduler key repays as much of your vault's debt as its USDC cash and your cap allow. A rule on your account lets that key call your vault's repay and nothing else, and Veltrin's vault policy holds it to the cap on chain.
      </p>
      {sent?.kind !== "set" &&
        unlisted.map(({ id, limits }) => (
          <div key={id} className="notice notice-warn" role="status">
            <RotateCcw className="i" aria-hidden="true" />
            <div>
              <b>Rule #{id} on your account is live, and Veltrin has no record of it.</b>
              <p>
                It lets a scheduler key repay up to {money(limits?.cap ?? "0")} USDC {per(limits?.periodSeconds ?? 0)}. This can happen when a change lands after the page loses its connection. Turn it off, then set the cap you want.
              </p>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => turnOffUnlisted(id)} disabled={pending}>
                {pending && <LoaderCircle className="i spin" aria-hidden="true" />}
                Turn off rule #{id}
              </button>
            </div>
          </div>
        ))}
      {!offered ? (
        <p className="notice notice-info">
          <RotateCcw className="i" aria-hidden="true" />
          <span>Automatic repayment is off on this server.</span>
        </p>
      ) : rule ? (
        <>
          <ChainLimits rule={rule} onChain={onChain} />
          <h3 className="repay-sub">Recent repayments</h3>
          <Repayments rule={rule} />
          <div className="form-actions">
            <button type="button" className="btn btn-quiet" onClick={() => turnOff(rule)} disabled={pending}>
              {pending && <LoaderCircle className="i spin" aria-hidden="true" />}
              {sent?.kind === "remove" ? "Finish turning it off" : pending ? "Turning it off" : "Turn off automatic repayment"}
            </button>
          </div>
          <p className="hint">Turning it off removes the rule from your account. The scheduler key can't repay after that, and nothing else on the account changes.</p>
        </>
      ) : unlisted.length > 0 && sent?.kind !== "set" ? null : (
        <form className="form" onSubmit={turnOn} noValidate>
          <PolicyNote />
          <div className="field">
            <label htmlFor="repay-cap">
              Most Veltrin may repay in a day <small>From your vault's USDC cash</small>
            </label>
            <div className="input-wrap">
              <input
                id="repay-cap"
                className="input"
                inputMode="decimal"
                autoComplete="off"
                placeholder="25.00"
                value={cap}
                onChange={(event) => setCap(event.target.value)}
                onBlur={() => setTouched(cap !== "")}
                aria-invalid={capError !== null}
                aria-describedby={capError ? "repay-cap-error" : undefined}
                disabled={pending || sent !== null}
              />
              <span className="unit">
                <Logo name="usdc" size={16} decorative />
                USDC
              </span>
            </div>
            {capError && (
              <p id="repay-cap-error" className="error-text">
                {capError}
              </p>
            )}
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn-signal" disabled={pending}>
              {pending && <LoaderCircle className="i spin" aria-hidden="true" />}
              {sent?.kind === "set" ? "Confirm automatic repayment" : pending ? "Turning it on" : "Sign and turn on"}
            </button>
          </div>
        </form>
      )}
      <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>
    </section>
  );
}

/** The passkey account's part of /app/rules: automatic repayment, and the account's rules as the chain holds them. */
export function AccountRulesSection({ account, vault }: { account: string; vault: string }): ReactNode {
  return (
    <div className="two-col rules-cols repay-cols">
      <RepayCapCard account={account} vault={vault} />
      <AccountRulesList account={account} vault={vault} />
    </div>
  );
}
