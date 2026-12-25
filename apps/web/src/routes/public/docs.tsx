import type { ReactNode } from "react";
import { BLEND_POOL, COLLECTION_WASM, STELLAR, VAULT_WASM } from "../../../../../packages/chains/src/network.ts";
import { EVM_CHAINS } from "../../../../../packages/chains/src/registry.ts";
import { baselines, crashes, demo, gates, incomeFee, limit, muxed, payment } from "../../lib/evidence.ts";
import { isPositive, money, owed, seconds } from "../../lib/format.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { REPO_URL } from "../../shell/public-shell.tsx";
import { Explorer, InfoChapter, InfoPage, TxProof, stellarContract } from "./info.tsx";

const CHAPTERS = [
  { id: "payments", title: "How a payment moves" },
  { id: "income", title: "How income splits" },
  { id: "api", title: "API" },
  { id: "contracts", title: "Contracts" },
  { id: "evidence", title: "Evidence" },
];

const ROUTES: { method: "GET" | "POST"; path: string; does: string }[] = [
  { method: "GET", path: "/health/live", does: "The process is up." },
  { method: "GET", path: "/health/ready", does: "The database and Stellar RPC answer. 503 if not." },
  { method: "GET", path: "/status", does: "Readiness, the worker's last step and the demo payer's allowance." },
  { method: "GET", path: "/vaults/:vault", does: "A vault's position: cash, reserve, debt, credit, health, rule and price checks." },
  { method: "GET", path: "/vaults/:vault/activity", does: "Every transfer in and out, with its timeline and split." },
  { method: "GET", path: "/vaults/:vault/invoices", does: "The vault's invoices." },
  { method: "GET", path: "/accounts/:account/vault", does: "The vault a Stellar account owns, if any." },
  { method: "GET", path: "/quotes/:id", does: "A quote and its plans." },
  { method: "GET", path: "/receipts/:id", does: "A transfer's receipt, with both chains' hashes." },
  { method: "GET", path: "/invoices/:id", does: "An invoice and its payments." },
  { method: "GET", path: "/invoices/:id/checkout", does: "The two calls that pay an invoice from Base or Arbitrum Sepolia, chosen with ?from=." },
  { method: "POST", path: "/quotes", does: "Quote a payment to an address on Base, Arbitrum or Ethereum Sepolia, priced three ways." },
  { method: "POST", path: "/quotes/:id/transaction", does: "Build the transaction for the chosen plan, for the owner to sign." },
  { method: "POST", path: "/payments", does: "Submit the signed payment. Refused unless it is exactly the one prepared." },
  { method: "POST", path: "/vaults/:vault/transactions", does: "Build an owner action: deposit, withdraw, repay, rule, pause and the rest." },
  { method: "POST", path: "/accounts/:account/vault", does: "Build the transaction that creates a vault." },
  { method: "POST", path: "/transactions", does: "Relay a signed transaction this API prepared." },
  { method: "POST", path: "/invoices", does: "Create an invoice and its collection address." },
  { method: "POST", path: "/invoices/:id/open", does: "Build the transaction that opens an invoice's collection." },
  { method: "POST", path: "/invoices/:id/payments", does: "Report a burn on Base or Arbitrum Sepolia that pays an invoice." },
  { method: "POST", path: "/invoices/:id/demo-payment", does: "Have the capped demo payer pay a small invoice." },
];

const STELLAR_NETWORK = "Stellar testnet";

const CONTRACTS: { name: string; network: string; id: string; href: string }[] = [
  ...[
    { name: "Demo vault", id: DEMO_VAULT },
    { name: "Blend pool", id: BLEND_POOL },
    { name: "USDC", id: STELLAR.usdc },
    { name: "CCTP token messenger", id: STELLAR.messenger },
    { name: "CCTP message transmitter", id: STELLAR.transmitter },
    { name: "CCTP forwarder", id: STELLAR.forwarder },
  ].map((row) => ({ ...row, network: STELLAR_NETWORK, href: stellarContract(row.id) })),
  ...Object.values(EVM_CHAINS)
    .filter(({ proof }) => proof.payout !== null || proof.income !== null)
    .flatMap(({ name: network, usdc, messenger, transmitter, explorer }) =>
      [
        { name: "USDC", id: usdc },
        { name: "CCTP token messenger", id: messenger },
        { name: "CCTP message transmitter", id: transmitter },
      ].map((row) => ({ ...row, network, href: `${explorer}/address/${row.id}` })),
    ),
];

const evidenceUrl = (path: string): string => `${REPO_URL}/blob/main/evidence/${path}`;

/** Seconds read better up to two minutes; past that, minutes. */
function took(secondsTaken: number): string {
  return secondsTaken < 120 ? seconds(secondsTaken * 1000) : `${Math.round(secondsTaken / 60)} min`;
}

function Times({ values }: { values: number[] }): ReactNode {
  return <>{values.map((value) => seconds(value * 1000)).join(", ")}</>;
}

export function Docs(): ReactNode {
  const [fast, standard] = gates.income;
  return (
    <InfoPage label="Docs" title="How Veltrin works." line="The path of a payment and an income, the API that prepares them, the contracts they touch, and the runs that measured each one." chapters={CHAPTERS}>
      <InfoChapter id="payments" title="How a payment moves">
        <ol>
          <li>You ask for a quote to an address on a proven chain. The API reads your vault, checks prices, and prices every plan: cash, a sale, credit, or a mix.</li>
          <li>You pick a plan. The API builds one Stellar transaction for it and keeps its hash.</li>
          <li>Your wallet signs it. The API accepts it only if it is the transaction it built, signed by the vault's owner, before the quote expires.</li>
          <li>The vault borrows what cash doesn't cover and burns the USDC through Circle CCTP. Your XLM stays as collateral.</li>
          <li>Circle attests the burn and its forwarder mints the USDC to the recipient on their chain. If no mint lands within two minutes, the worker mints it. Both hashes go on the receipt.</li>
        </ol>
        <p>
          Three measured payouts of {money(gates.payouts[0]?.sent ?? "0")} USDC took <Times values={gates.payouts.map(({ seconds: value }) => value)} /> from the burn on Stellar to the mint on Base.
        </p>
      </InfoChapter>

      <InfoChapter id="income" title="How income splits">
        <ol>
          <li>You create an invoice. The vault opens a collection contract for it, an address on Stellar that can only pay the vault.</li>
          <li>The payer burns USDC on Base or Arbitrum Sepolia with that address as the destination, from any wallet.</li>
          <li>The worker mints it on Stellar into the collection, then calls <code>allocate</code>, which applies your rule: repay, reserve, and the rest to you.</li>
        </ol>
        <p>
          On the demo vault, {money(demo.income.amount)} USDC from Base arrived as {money(demo.income.split.received, 4)} after Circle's {owed(incomeFee, 4)} fee, and split {money(demo.income.split.repaid)} repaid, {money(demo.income.split.reserved)} reserved and {money(demo.income.split.released)} to the owner.
        </p>
        <p>
          Income defaults to fast transfers. Fast was attested in {fast ? took(fast.attestedSeconds) : ""}, standard in {standard ? took(standard.attestedSeconds) : ""} with no fee. A W address, the vault's address with an invoice ID in it, takes direct USDC transfers on Stellar too: <TxProof tx={muxed.transfer} />.
        </p>
      </InfoChapter>

      <InfoChapter id="api" title="API">
        <p>JSON over HTTPS. Requests that write are limited to a burst of 6, then 12 a minute per client.</p>
      </InfoChapter>
      <div className="info-table-wrap">
        <table className="table info-table">
          <caption className="sr-only">API routes</caption>
          <thead>
            <tr>
              <th scope="col">Route</th>
              <th scope="col">What it does</th>
            </tr>
          </thead>
          <tbody>
            {ROUTES.map(({ method, path, does }) => (
              <tr key={`${method} ${path}`}>
                <th scope="row">
                  <span className={`method method-${method.toLowerCase()}`}>{method}</span>
                  <code>{path}</code>
                </th>
                <td>{does}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <InfoChapter id="contracts" title="Contracts">
        <p>Every vault runs the same uploaded code, and so does every collection. You can check both hashes against a build of the repository.</p>
        <dl className="kv info-kv info-hashes">
          <div>
            <dt>Vault wasm</dt>
            <dd>
              <code>{VAULT_WASM}</code>
            </dd>
          </div>
          <div>
            <dt>Collection wasm</dt>
            <dd>
              <code>{COLLECTION_WASM}</code>
            </dd>
          </div>
        </dl>
      </InfoChapter>
      <div className="info-table-wrap">
        <table className="table info-table">
          <caption className="sr-only">Contracts on testnet</caption>
          <thead>
            <tr>
              <th scope="col">Contract</th>
              <th scope="col">Address</th>
            </tr>
          </thead>
          <tbody>
            {CONTRACTS.map(({ name, network, id, href }) => (
              <tr key={`${network}-${name}`}>
                <th scope="row">
                  {name}
                  <small>{network}</small>
                </th>
                <td>
                  <Explorer href={href}>
                    <code>{id}</code>
                  </Explorer>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <InfoChapter id="evidence" title="Evidence">
        <p>Each file is a run on testnet, recorded with its transaction hashes. The numbers below come straight from them.</p>
      </InfoChapter>
      <ul className="evidence-list">
        <li>
          <Explorer href={evidenceUrl("gate-zero/G0.3.json")}>
            <code>gate-zero/G0.3.json</code>
          </Explorer>
          <p>
            Payouts from the vault to Base: <Times values={gates.payouts.map(({ seconds: value }) => value)} />, {money(gates.payouts[0]?.received ?? "0", 6)} delivered of {money(gates.payouts[0]?.sent ?? "0", 6)}.
          </p>
        </li>
        {gates.income.map((run) => (
          <li key={run.gate}>
            <Explorer href={evidenceUrl(`gate-zero/${run.gate}.json`)}>
              <code>gate-zero/{run.gate}.json</code>
            </Explorer>
            <p>
              Income at finality {run.finality}: attested in {took(run.attestedSeconds)}, {money(run.received, 5)} received of {money(run.sent)}, {isPositive(run.fee) ? `fee ${money(run.fee, 5)}` : "no fee"}. Mint <TxProof tx={run.mint} />.
            </p>
          </li>
        ))}
        <li>
          <Explorer href={evidenceUrl("gate-zero/G0.5.json")}>
            <code>gate-zero/G0.5.json</code>
          </Explorer>
          <p>
            A direct transfer to the W address with invoice ID {muxed.muxId}: <TxProof tx={muxed.transfer} />.
          </p>
        </li>
        <li>
          <Explorer href={evidenceUrl("gate-zero/G0.6.json")}>
            <code>gate-zero/G0.6.json</code>
          </Explorer>
          <p>
            A borrow that failed on chain left the debt exactly as it was, and the retry went through: <TxProof tx={gates.retry.failed} /> then <TxProof tx={gates.retry.succeeded} />.
          </p>
        </li>
        <li>
          <Explorer href={evidenceUrl("gate-zero/G0.7.json")}>
            <code>gate-zero/G0.7.json</code>
          </Explorer>
          <p>
            A keeper split {money(gates.split.received)} USDC into {money(gates.split.repaid)} repaid, {money(gates.split.reserved)} reserved and {money(gates.split.released)} released. Allocating again was refused.
          </p>
        </li>
        <li>
          <Explorer href={evidenceUrl("gate-zero/G0.8.json")}>
            <code>gate-zero/G0.8.json</code>
          </Explorer>
          <p>
            The price check: the pool at {gates.prices.pool} USD per XLM, {gates.prices.reflectorGapBps} basis points from Reflector and {gates.prices.redstoneGapBps} from RedStone.
          </p>
        </li>
        <li>
          <Explorer href={evidenceUrl("payments/payment-from-credit.json")}>
            <code>payments/payment-from-credit.json</code>
          </Explorer>
          <p>
            A payment from credit, burn <TxProof tx={payment.burn} /> and mint <TxProof tx={payment.mint} />, with a stranger's signature and a second submission both refused.
          </p>
        </li>
        <li>
          <Explorer href={evidenceUrl("payments/credit-limit.json")}>
            <code>payments/credit-limit.json</code>
          </Explorer>
          <p>
            The modelled credit limit was {limit.modelLimit} USDC. The pool accepted a borrow of {limit.under.amount} and refused {limit.over.amount} with <code>{limit.over.pool}</code>, because health would fall below 1.
          </p>
        </li>
        <li>
          <Explorer href={evidenceUrl("demo/fund-vault-c8738cdd856c.json")}>
            <code>demo/fund-vault-c8738cdd856c.json</code>
          </Explorer>
          <p>
            Funding the demo vault: debt went from {owed(demo.before.debt)} to {owed(demo.afterCredit.debt)} after a {demo.credit.amount} USDC payment from credit, then to {owed(demo.afterIncome.debt)} after {money(demo.income.amount)} USDC of income.
          </p>
        </li>
        {[...crashes, ...baselines].map((run) => (
          <li key={run.gate}>
            <Explorer href={evidenceUrl(`settlement/${run.gate}.json`)}>
              <code>settlement/{run.gate}.json</code>
            </Explorer>
            <p>
              {run.what}. {run.outcome}: {money(run.left, 6)} left the source, {run.delivered === null ? "nothing arrived" : `${money(run.delivered, 6)} arrived`}, settled in {took(run.seconds)}.
            </p>
          </li>
        ))}
      </ul>
    </InfoPage>
  );
}
