import type { ReactNode } from "react";
import { Link } from "react-router";
import { InfoChapter, InfoPage } from "./info.tsx";

const LIMITS: { name: string; value: string; detail: string }[] = [
  { name: "Networks", value: "Testnet only", detail: "Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. No real money moves." },
  { name: "Collateral", value: "XLM", detail: "One collateral asset, held in a Blend pool. Credit is in USDC." },
  { name: "Blend", value: "Blend's official v2.1 deployment", detail: "New vaults use one Blend v2.1 pool, deployed by Blend's official v2.1 factory and backed by Blend's official testnet backstop." },
  { name: "Chains", value: "Four EVM testnets", detail: "Payments go to Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy. Income comes from the same four, or as a direct USDC transfer on Stellar." },
  { name: "Quotes", value: "2 minutes", detail: "Sign within two minutes or ask for a new quote. A quote can be paid once." },
  { name: "Demo payer", value: "5 USDC a payment", detail: "It pays demo invoices of up to 5 USDC, at most 5 USDC a day to any one vault, and 30 USDC a day in total." },
  { name: "Direct payouts", value: "From 1 USDC", detail: "For a payout signed outside the app, the worker pays to relay it only from 1 USDC, and at most 5 times a vault in any 24 hours. Anyone with Circle's attestation can finish the rest." },
  { name: "Fallback mint", value: "Base and Arbitrum Sepolia", detail: "The worker's own gasless mint, for a payout Circle's forwarder hasn't delivered in two minutes, has a recorded run on Base Sepolia and Arbitrum Sepolia. Pimlico refuses it on Ethereum Sepolia, so payouts there rely on Circle's forwarder." },
  { name: "Writes", value: "12 a minute", detail: "Requests that write are limited to a burst of 6, then 12 a minute per client." },
  { name: "Signing", value: "Stellar wallet or passkey", detail: "Owners sign with a Stellar wallet, or with a passkey for a smart account." },
  { name: "Fee relay", value: "1 XLM a call", detail: "Veltrin's fee account pays a passkey account's fees, at most 1 XLM for one call and 100 XLM a day in all, and at most 30 calls an hour for one contract." },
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
