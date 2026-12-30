import type { ReactNode } from "react";
import { Link } from "react-router";
import { PRICE_POLICY } from "../../../../../packages/domain/src/prices.ts";
import { gates, payment } from "../../lib/evidence.ts";
import { InfoChapter, InfoPage, TxProof } from "./info.tsx";

const OWNER_ONLY = ["deposit", "withdraw", "borrow", "repay", "pay_out", "borrow_and_pay_out", "sell", "sell_and_pay_out", "withdraw_cash", "release_reserve", "set_rule", "set_paused", "open_collection", "recover"];

const CHAPTERS = [
  { id: "owner", title: "What takes the owner's signature" },
  { id: "keys", title: "The API never holds your key" },
  { id: "passkeys", title: "A passkey account" },
  { id: "scheduler", title: "What Veltrin's scheduler key does" },
  { id: "prices", title: "The API checks prices before credit" },
  { id: "testnet", title: "Testnet only" },
  { id: "limits", title: "Rate limits" },
];

export function Security(): ReactNode {
  return (
    <InfoPage label="Security" title="What Veltrin can do with your money, and what it can't." line="Your vault is a contract that answers to you, through your Stellar account or your passkey. Veltrin prepares transactions and watches transfers. It signs for your vault only if you start with a passkey and turn on automatic repayment or a schedule, with one key and within the limits you set." chapters={CHAPTERS}>
      <InfoChapter id="owner" title="What takes the owner's signature">
        <p>Every vault function that moves funds or changes a setting asks the vault's owner to authorize it first. A Stellar account does that by signing. A passkey account does it with your passkey, or with a key you gave a rule to, such as <a href="#scheduler">Veltrin's scheduler key</a>. These are:</p>
        <ul className="info-codes">
          {OWNER_ONLY.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
        <p>
          One function, <code>allocate</code>, can be called by anyone. It applies the owner's rule to what an invoice has collected and sends nothing anywhere else, so a keeper can settle income without being trusted. Calling it twice is refused with <code>{gates.split.allocateAgain}</code>.
        </p>
        <p>Each invoice gets its own collection contract. It can only hand what it holds to the vault that deployed it.</p>
      </InfoChapter>

      <InfoChapter id="keys" title="The API never holds your key">
        <p>The API builds a transaction, your wallet signs it, and the API relays it. It relays only transactions it prepared itself, for the account that has to sign, before they expire. It isn't an open relay, and it can't create a transaction your wallet hasn't shown you. It holds two keys of its own, never yours: Veltrin's fee account, which pays a passkey account's network fees and can't sign for it, and the demo payer, a testnet Base key that pays checkout invoices.</p>
        <p>For a payment, the signed transaction must be exactly the one prepared for the quote and signed by the vault's owner. Both refusals below were recorded on testnet against the payment <TxProof tx={payment.burn} />.</p>
        <dl className="kv info-kv">
          <div>
            <dt>Signed by someone else</dt>
            <dd>"{payment.refused.strangersSignature}"</dd>
          </div>
          <div>
            <dt>Sent a second time</dt>
            <dd>"{payment.refused.secondPayment}"</dd>
          </div>
        </dl>
      </InfoChapter>

      <InfoChapter id="passkeys" title="A passkey account">
        <p>
          Start with a passkey and your vault's owner is a smart account with a rule that names your passkey, which signs alone. The passkey's private key stays on your device or in the passkey manager that syncs it, and it works on veltrin.xyz only. The page signs each change in your browser, and Veltrin's fee relay sends it and pays the fee.
          Veltrin's fee account also sends a new passkey account 20 testnet XLM once, so you can deposit, borrow and pay without a wallet. It sends only to accounts its own relay deployed, at most 400 XLM a day, and stops while it holds less than 1,000 XLM.
        </p>
        <p>
          A passkey prompt names the site, not the call. The app's sheet says what you're signing, but that label comes from the same app, where a wallet shows you the contract, function and arguments itself. The recovery key you save controls the account and, through it, what your vault holds, so keep it as safe as the passkey. <Link to="/docs/security#a-passkey-account">Security in the docs</Link> has the details.
        </p>
      </InfoChapter>

      <InfoChapter id="scheduler" title="What Veltrin's scheduler key does">
        <p>
          On a passkey account you can turn on automatic repayment or add a payment schedule. Each one adds a rule to your account that names the scheduler key, which Veltrin's worker holds. From then on the worker signs with that key alone, and you aren't asked again: once a day it can call <code>repay</code> up to your cap, from the vault's cash to its own debt, and on each due date it can call <code>pay_out</code>, which burns the vault's USDC to pay the one recipient on the one chain you chose.
        </p>
        <p>
          The key can't change those limits, call anything else, or act for a vault without such a rule. The rule holds each run's amount, fee and timing. A schedule's total limit and last run are kept by Veltrin's API. Turning off repayment or cancelling the schedule removes the rule, and the key can do nothing more for your vault. The contract that enforces the rules, the vault policy, is Veltrin's own new code, and no one outside Veltrin has audited it. On a vault a Stellar account owns, no Veltrin key can move money, and you sign each scheduled run yourself.
        </p>
      </InfoChapter>

      <InfoChapter id="prices" title="The API checks prices before credit">
        <p>
          Credit depends on the price of XLM, so the API compares the Blend pool's own price with one other feed, RedStone, before it lends. The pool reads Reflector's price through Veltrin's deployment of Blend's oracle-aggregator, so Reflector can't be the check. The pool's price has to be under {PRICE_POLICY.poolMaxAgeSeconds / 3600} hours old. If RedStone's price is more than {PRICE_POLICY.maxGapBps} basis points away, or isn't fresh, plans that borrow are refused and the app says which check failed. Veltrin's API makes that check before it builds a payment from credit. The vault doesn't, so a borrow you sign straight to the vault skips it.
        </p>
        <p>
          The recorded check put the pool at {gates.prices.pool} USD, {gates.prices.redstoneGapBps} basis points from RedStone.
        </p>
      </InfoChapter>

      <InfoChapter id="testnet" title="Testnet only">
        <p>Veltrin runs on Stellar testnet and pays out on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. Nothing in it holds real money, and none of Veltrin's contracts has had a third-party audit.</p>
        <p>The worker, its scheduler key, the fee account and the demo payer sign with disposable testnet keys, funded from testnet faucets, that live only in the server's environment and never in the repository. The demo payer sends at most 5 USDC a payment, 5 USDC a day to any one vault and 30 USDC a day in total. The fee account sends starter XLM on testnet only and never asks a faucet for it. See the <Link to="/limits">limits</Link> for the rest.</p>
      </InfoChapter>

      <InfoChapter id="limits" title="Rate limits">
        <p>Every request is rate limited per client. Writes get a burst of 6, then 12 a minute. Reads get a burst of 60, then 120 a minute, and a vault's position is cached for 5 seconds, so several tabs share one reading.</p>
      </InfoChapter>
    </InfoPage>
  );
}
