# Veltrin

Pay across chains from credit backed by your assets, and let your income repay it.

The owner deploys a vault on Stellar. The vault holds its own Blend position, pays a Base
address through Circle's CCTP, and divides incoming payments by a rule only the owner can set.

This repository runs on testnet only. There is no web app yet. What exists today is the vault,
the per-invoice collection contract, a health service, and scripts that prove each step with
real transactions.

## Run it

You need Node 22.18 or newer, pnpm 10, Docker, and Stellar CLI 30.0.1. `rust-toolchain.toml`
selects the Rust version.

```sh
pnpm install --frozen-lockfile
pnpm build:contracts
pnpm verify
docker compose up -d
curl localhost:4000/health/ready
```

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

## Where things are

- `contracts/stellar/vault`: the vault, its income rule, and its Blend and CCTP calls
- `contracts/stellar/collection`: one receiving address per invoice
- `apps/api`: the health service
- `scripts/gates`: the scripts behind the evidence. `.env.example` lists what they read

## Testnet contracts

| Contract | Address |
|---|---|
| Vault | `CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR` |
| Blend v2 pool it uses | `CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW` |

The pool was deployed through Blend's official factory and is run by a third party. Its operator
sets the prices and can change or freeze it.
