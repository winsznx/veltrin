import type { ReactNode } from "react";
import { Link } from "react-router";
import { DEMO_VAULT } from "../../../../../packages/chains/src/network.ts";
import { money } from "../../lib/format.ts";
import { usePosition } from "../../lib/queries.ts";
import { InfoChapter, InfoPage } from "./info.tsx";

const LIMITS: { name: string; value: string; detail: string }[] = [
  { name: "Networks", value: "Testnet only", detail: "Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. No real money moves." },
  { name: "Collateral", value: "XLM", detail: "One collateral asset, held in a Blend pool. Credit is in USDC." },
  { name: "Blend", value: "Blend's official v2.1 deployment", detail: "New vaults use one Blend v2.1 pool, deployed by Blend's official v2.1 factory and backed by Blend's official testnet backstop." },
  { name: "Liquidation", value: "Repay before it starts", detail: "Once anyone starts a Blend liquidation on a vault, which takes health below 1.00, the pool refuses its repayments and new collateral until the auction ends. Withdrawing cash and paying from cash still work. The app warns when health falls under your floor." },
  { name: "Chains", value: "Four EVM testnets", detail: "Payments go to Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy. Income comes from the same four, or as a direct USDC transfer on Stellar." },
  { name: "Quotes", value: "2 minutes", detail: "Sign within two minutes or ask for a new quote. A quote can be paid once." },
  { name: "Demo payer", value: "5 USDC a payment", detail: "It pays demo invoices of up to 5 USDC, at most 5 USDC a day to any one vault, and 30 USDC a day in total." },
  { name: "Direct payouts", value: "From 1 USDC", detail: "For a payout signed outside the app, the worker pays to relay it only from 1 USDC, and at most 5 times a vault in any 24 hours. Anyone with Circle's attestation can finish the rest." },
  { name: "Fallback mint", value: "Base and Arbitrum Sepolia", detail: "The worker's own gasless mint, for a payout Circle's forwarder hasn't delivered in two minutes, has a recorded run on Arbitrum Sepolia, where the payout allowed the forwarder no fee and the worker minted once the two minutes were up. The run on Base Sepolia had Circle's forwarding off, so the worker minted with no wait. There's none on Polygon PoS Amoy. Pimlico refuses it on Ethereum Sepolia, so payouts there rely on Circle's forwarder." },
  { name: "Writes", value: "12 a minute", detail: "Requests that write are limited to a burst of 6, then 12 a minute per client." },
  { name: "Signing", value: "Stellar wallet or passkey", detail: "Owners sign with a Stellar wallet, or with a passkey for a smart account." },
  { name: "Fee relay", value: "1 XLM a call", detail: "Veltrin's fee account pays a passkey account's fees, at most 1 XLM for one call and 100 XLM a day in all, and at most 30 calls an hour for one contract." },
  { name: "Automatic runs", value: "Passkey accounts only", detail: "Veltrin's scheduler key can repay debt once a day or pay a schedule from cash, under a rule the owner adds and can remove. Vaults a Stellar account owns have neither." },
  { name: "Audits", value: "None yet", detail: "No third party has audited any of Veltrin's contracts. The newest is the vault policy, which enforces the limits on automatic repayment and passkey schedules." },
  {
    name: "Starter XLM",
    value: "20 XLM, once",
    detail:
      "Veltrin's fee account sends 20 testnet XLM once to each passkey account made on /start, at most 400 XLM a day in all, and none while it holds less than 1,000 XLM. Past either, send testnet XLM to the account from any wallet that can pay a contract address.",
  },
];

const HELD_BACK = [
  { name: "Batch payments", detail: "One recipient per payment." },
  { name: "Contacts", detail: "Recipients are EVM addresses, typed or pasted." },
  { name: "Commerce", detail: "Invoices only, no carts, products or refunds." },
  { name: "Developer tools", detail: "No API keys or webhooks. The API is open for reads." },
  { name: "Portfolio detail", detail: "Home shows the vault's totals, not a history of each position." },
];

/** What the pool can lend now, read through the demo vault, which is on the pool every new vault uses. */
function PoolLeft(): ReactNode {
  const free = usePosition(DEMO_VAULT).data?.poolFree;
  return (
    <div className="limit-card">
      <span>Left to borrow</span>
      <b>{free === undefined ? "Read from the pool" : `${money(free)} USDC`}</b>
      <p>What the Blend pool can lend now, shared by every vault on it. The pool stops lending at 95% of the USDC supplied. When it runs short, credit stops for everyone until someone repays or supplies more, and paying from cash still works.</p>
    </div>
  );
}

export function Limits(): ReactNode {
  return (
    <InfoPage label="Limits" title="What Veltrin does, and what it doesn't yet." line="The fixed limits of this build, and the features held back until the core is proven.">
      <div className="limit-grid">
        {LIMITS.map(({ name, value, detail }) => (
          <div key={name} className="limit-card">
            <span>{name}</span>
            <b>{value}</b>
            <p>{detail}</p>
          </div>
        ))}
        <PoolLeft />
      </div>

      <InfoChapter id="held-back" title="Held back">
        <p>These are planned and left out on purpose, so the payment path could be finished and measured first.</p>
        <dl className="held-list">
          {HELD_BACK.map(({ name, detail }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{detail}</dd>
            </div>
          ))}
        </dl>
        <p>
          The <Link to="/security">security</Link> page covers what the contracts and the API refuse.
        </p>
      </InfoChapter>
    </InfoPage>
  );
}
