# Veltrin

I'm paid in stablecoins on one chain and asked to pay on another, and the only fast way to cover a bill has been selling something I wanted to keep. Veltrin lets me pay from credit against what I hold, and lets my next payment clear the debt.

Pay across chains from credit backed by your assets, and let your income repay it.

The owner deploys a vault on Stellar. The vault holds its own Blend position, pays a Base
address through Circle's CCTP, and divides incoming payments by a rule only the owner can set.

This repository runs on testnet only. There is no web app yet. What exists today is the vault,
the per-invoice collection contract, a worker that settles transfers in both directions, an API
that serves receipts, and scripts that prove each step with real transactions.

## Run it

You need Node 22.18 or newer, pnpm 10, Docker, and Stellar CLI 30.0.1. `rust-toolchain.toml`
selects the Rust version.

```sh
pnpm install --frozen-lockfile
pnpm build:contracts
docker compose up -d --wait
pnpm verify
curl localhost:4000/health/ready
```

`pnpm verify` tests the store against the Postgres that compose starts. The worker spends testnet
gas, so it stays off until you put funded keys in `.env` and run
`docker compose --profile worker up -d`.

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
- `packages/domain`: settlement states and finality settings
- `packages/chains`: Stellar, Base and CCTP calls
- `packages/store`: transfers, leases and history in Postgres
- `apps/worker`: the settlement worker, and `reconcile`, which checks finished transfers on chain again
- `apps/api`: health and receipts
- `scripts/gates`: the scripts behind the evidence. Copy `.env.example` to `.env`, fill in funded
  testnet keys, and run one with `pnpm gate scripts/gates/settlement.ts`

## Testnet contracts

| Contract | Address |
|---|---|
| Vault | `CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR` |
| Blend v2 pool it uses | `CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW` |

The pool was deployed through Blend's official factory and is run by a third party. Its operator
sets the prices and can change or freeze it.

## Outside user

No freelancer outside the team has run a payment through Veltrin yet. There is no outside test to
report.

## Where the code came from

All code in this repository was written here, starting on 20 December 2026.
