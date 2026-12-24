# Veltrin

I'm paid in stablecoins on one chain and asked to pay on another, and the only fast way to cover a bill has been selling something I wanted to keep. Veltrin lets me pay from credit against what I hold, and lets my next payment clear the debt.

Pay across chains from credit backed by your assets, and let your income repay it.

The owner deploys a vault on Stellar. The vault holds its own Blend position, pays a Base
address through Circle's CCTP, and divides incoming payments by a rule only the owner can set.

This repository runs on testnet only. It holds the vault, the per-invoice collection contract, a
worker that settles transfers in both directions, an API that quotes payments and relays the
owner's signed transactions, the web app, and scripts that prove each step with real transactions.

## Run it

You need Node 22.18 or newer, pnpm 10, Docker, and Stellar CLI 30.0.1. `rust-toolchain.toml`
selects the Rust version.

```sh
pnpm install --frozen-lockfile
pnpm build:contracts
docker compose up -d --wait
docker compose --profile test up -d --wait test-db
pnpm verify
curl localhost:4000/health/ready
```

`pnpm verify` runs every test against `test-db`, a throwaway Postgres on port 5472 that keeps
nothing on disk. Set `TEST_DATABASE_URL` to point the tests somewhere else. They never read
`DATABASE_URL`, so they can't touch the stack's own database. The worker spends testnet
gas, so it stays off until you put funded keys in `.env` and run
`docker compose --profile worker up -d`.

## The web app

```sh
VITE_API_URL=http://localhost:4000 pnpm --filter web dev
```

The API only answers browsers from the origins in `WEB_ORIGINS`, a comma separated list that
defaults to `http://localhost:5173`. `VITE_DEMO_VAULT` picks the vault that Open the demo watches.
The owner signs every vault change in their own Stellar wallet. The app builds the transaction
through the API, the wallet signs it, and the API checks the signer before it sends it.

Public pages: `/` (the landing), `/start`, `/connect`, `/checkout/:id` for someone paying an
invoice, `/receipt/:id`, `/security`, `/about`, `/docs`, `/status` and `/limits`. `/demo` opens
the funded demo vault read-only.

The app, under `/app`: Overview, `vault/new`, `fund`, `pay/new` and `pay/:id`, `receive`,
`invoices/new` and `invoices/:id`, `credit`, `rules`, `activity` and `activity/:id`, and
`settings`.

The demo invoice payer pays checkout invoices from a testnet Base key, at most 5 USDC a payment
and 30 USDC a day. It is off unless `DEMO_PAYER_SECRET` is set.

The pages carry `noindex` until submission.

## What was measured

Every row links to the recorded hashes, amounts and timings.

| Step | Result | Evidence |
|---|---|---|
| The vault owns its Blend collateral and debt | Passed | [G0.2](evidence/gate-zero/G0.2.json) |
| Vault to Base Sepolia, three payouts | 11 to 13 seconds from burn to mint | [G0.3](evidence/gate-zero/G0.3.json) |
| Base Sepolia to an invoice address | 11 seconds from burn to receipt with fast finality | [G0.4](evidence/gate-zero/G0.4-fast.json) |
| The same route at standard finality | 15 minutes 27 seconds, with no Circle fee | [G0.4](evidence/gate-zero/G0.4-standard.json) |
| A W address payment carries its ID in the event | Passed | [G0.5](evidence/gate-zero/G0.5.json) |
| A failed burn rolls back the borrow | Passed, with the failed transaction on the ledger | [G0.6](evidence/gate-zero/G0.6.json) |
| Any account can apply the owner's rule, and nothing else | Passed | [G0.7](evidence/gate-zero/G0.7.json) |
| Pool price against two independent feeds | Within 72 basis points | [G0.8](evidence/gate-zero/G0.8.json) |

## Paying from credit

`POST /quotes` takes a vault, a Base address and the amount the recipient should get. It reads the
vault's cash, its Blend position and the pool's prices, then prices three plans: cash, cash plus
credit, and credit. Each plan shows what is borrowed, debt and health before and after, the
borrow rate, and why it can't be used if it can't. Health is computed with the pool's own rounding,
and new credit is refused when the pool's price is over two hours old or more than 200 basis
points from Reflector or RedStone.

The owner picks a plan, and `POST /quotes/:id/transaction` returns the one transaction to sign.
`POST /payments` accepts it only if it is that exact transaction, signed by the vault's owner,
before the quote expires two minutes after it was given. A quote pays once. The API never holds
a key.

| Check | Result | Evidence |
|---|---|---|
| Paid 0.5 USDC to Base from credit | The recipient got 0.500000. Debt went from 0.2502633 to 0.8028534 and health from 884.55 to 275.73, as reviewed. Reconciled in 18.7 seconds | [run](evidence/payments/payment-from-credit.json) |
| The same quote, signed by another account | Refused, nothing sent | [run](evidence/payments/payment-from-credit.json) |
| The same signed transaction sent twice | Refused the second time | [run](evidence/payments/payment-from-credit.json) |
| The planner's borrow limit | The pool accepted 0.01 USDC under it and refused 0.01 over it with `InvalidHf` | [run](evidence/payments/credit-limit.json) |

## How a transfer survives a crash

The worker saves a transaction's hash before it sends the transaction. After a crash, the next
worker looks that hash up and carries on. It never burns twice, because the owner signs the burn
and the worker only follows it. It can't deliver twice, because CCTP accepts each message once.
If somebody else delivers a payment or applies the rule first, the worker finds their transaction
and records it.

These runs used the real worker as its own process and real testnet transfers. A crash means the
process was killed with SIGKILL. Times start when the transfer is recorded.

| Scenario | Result | Evidence |
|---|---|---|
| Payout with two workers running | Reconciled in 14.4 seconds, one burn and one mint | [run](evidence/settlement/out-two-workers.json) |
| Worker killed after the burn, replaced 20 seconds later | Reconciled 28.9 seconds in, one burn and one mint | [run](evidence/settlement/out-crash-after-burn.json) |
| Worker killed as it delivered a payout itself | Retried the same message, reconciled in 51.7 seconds | [run](evidence/settlement/out-own-relay-crash.json) |
| Burn signed but never sent | Reported as not sent after it expired at 63 seconds, vault unchanged | [run](evidence/settlement/out-never-sent.json) |
| Incoming payment, fast finality | Received and divided by the rule in 17.1 seconds | [run](evidence/settlement/in-fast.json) |
| Incoming payment, standard finality | Received and divided by the rule in 20 minutes 21 seconds, with no Circle fee | [run](evidence/settlement/in-standard.json) |
| Incoming payment, worker killed twice | Same two transactions picked up, 37.8 seconds | [run](evidence/settlement/in-crash-twice.json) |
| Delivered and divided by another account | Found both transactions and sent none | [run](evidence/settlement/in-settled-by-others.json) |

Two paths have only been tested without a network: renewing a fast attestation, which lapses after
about a day, and answering a rate limit from Circle.

## Where things are

- `contracts/stellar/vault`: the vault, its income rule, and its Blend and CCTP calls
- `contracts/stellar/collection`: one receiving address per invoice
- `packages/domain`: settlement states, finality settings, Blend's health and rate math, the
  funding planner and the price checks
- `packages/chains`: Stellar, Base, CCTP, Blend and price feed calls
- `packages/store`: transfers, leases, history and quotes in Postgres
- `apps/worker`: the settlement worker, and `reconcile`, which checks finished transfers on chain again
- `apps/api`: health, quotes, payments, receipts, vault positions, invoices and the relay for the
  owner's signed transactions
- `apps/web`: the landing and the app, in React with Vite
- `scripts/gates`: the scripts behind the evidence. Copy `.env.example` to `.env`, fill in funded
  testnet keys, and run one with `pnpm gate scripts/gates/settlement.ts`

## Testnet contracts

| Contract | Address |
|---|---|
| Vault | `CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR` |
| Blend v2 pool it uses | `CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW` |

The pool isn't Blend's own testnet pool. Blend's factory deployed it, in transaction
`e0c6be31…`, for a third party who administers it and runs the oracle that prices it. Veltrin
uses it because it lends Circle's testnet USDC. Blend's own pool lends Blend's test USDC, which
CCTP can't burn. Its operator can change prices or freeze it, which is why the API checks
Reflector and RedStone before lending against it.

Testnet rent is paid ahead. `pnpm gate scripts/extend-ttl.ts` extends every code and instance
entry due within 60 days to 90 days and records each live-until ledger under
[`evidence/rent/`](evidence/rent).

## Official sources

Every address Veltrin trusts and doesn't own, with the official page it came from.
`pnpm check:sources` reads each one on chain and fails if any differs, or if this table drifts from
[`packages/chains/src/sources.ts`](packages/chains/src/sources.ts). It needs no keys.

| What | Network | Address | Source | Checked by |
|---|---|---|---|---|
| USDC issuer | Stellar testnet | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| USDC asset contract | Stellar testnet | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | [developers.stellar.org](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset) | CLI derivation |
| XLM asset contract | Stellar testnet | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | [developers.stellar.org](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset) | CLI derivation |
| CCTP TokenMessengerMinter | Stellar testnet | `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` | [developers.circle.com](https://developers.circle.com/cctp/references/stellar-contracts) | docs table |
| CCTP MessageTransmitter | Stellar testnet | `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY` | [developers.circle.com](https://developers.circle.com/cctp/references/stellar-contracts) | docs table |
| CCTP CctpForwarder | Stellar testnet | `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` | [developers.circle.com](https://developers.circle.com/cctp/references/stellar-contracts) | docs table |
| Circle attestation API (sandbox) | CCTP testnets | `https://iris-api-sandbox.circle.com` | [developers.circle.com](https://developers.circle.com/cctp/references/technical-guide) | docs table |
| Blend v2 pool factory | Stellar testnet | `CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6` | [github.com](https://github.com/blend-capital/blend-utils/blob/3e719416a3c8c3ada8cc1e82ac088953c087205d/testnet.contracts.json) | docs table |
| Blend v2 pool lending Circle USDC | Stellar testnet | `CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW` | [stellar.expert](https://stellar.expert/explorer/testnet/tx/e0c6be314bcb13286c629223e90d8d5f29773ff397ae6db78750112f646535ae) | deploy transaction |
| Reflector external prices | Stellar testnet | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [orchestrator-testnet.reflector.network](https://orchestrator-testnet.reflector.network/config) | docs table |
| RedStone price adapter | Stellar testnet | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [github.com](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/88bfc0b3a13239c38ec97405a70270dae3ac9961/packages/stellar-connector/stellar/redstone_adapter-id.testnet) | docs table |
| Soroswap router | Stellar testnet | `CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD` | [github.com](https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json) | docs table |
| Soroswap factory | Stellar testnet | `CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY` | [github.com](https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json) | docs table |
| USDC | Base Sepolia | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Base Sepolia | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Base Sepolia | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| USDC | Ethereum Sepolia | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Ethereum Sepolia | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Ethereum Sepolia | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| USDC | Arbitrum Sepolia | `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Arbitrum Sepolia | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Arbitrum Sepolia | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |

"Docs table" means the address is printed on that page. "CLI derivation" means `stellar contract id
asset` derives it from the asset, as the page describes. "Deploy transaction" means the check reads
the transaction that created the contract.

## Limits

This build has fixed limits, and the web app's `/limits` page lists the same ones.

- Stellar testnet and Base Sepolia only. No real money moves.
- One collateral asset, XLM, held in one Blend pool. Credit is in USDC.
- Payments go to Base addresses only. Income comes from Base.
- A quote must be signed within two minutes and can be paid once.
- The demo payer pays invoices of up to 5 USDC, and 30 USDC a day in total.
- Requests that write are limited to a burst of 6, then 12 a minute per client.
- Owners sign with a Stellar wallet. There are no API keys or webhooks.
- Invoices only: no carts, products or refunds.

## Outside user

No freelancer outside the team has run a payment through Veltrin yet. There is no outside test to
report.

## Where the code came from

All code in this repository was written here, starting on 20 December 2026.

Icons are [Lucide](https://lucide.dev), under the ISC licence. The Stellar, Base and USDC logos
come from each project's official brand kit and are used to name the chain or asset they stand
for. The typeface is Switzer from Indian Type Foundry, loaded from Fontshare's API under the
Fontshare licence. No font file is in this repository.
