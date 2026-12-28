# Evidence

Each file here is what a run observed on Stellar testnet and the EVM testnets, written by the script named next to it. Every transaction hash in a file can be checked on a public explorer.

Files recorded from 25 Dec 2026 on name the commit whose code ran (`commit`) and whether code outside `evidence/` had uncommitted changes at the time (`uncommittedChanges`). Older files don't, so for them this table gives only the commit that added the file, which came after the run. The code that produced an older file may differ from that commit's: the settlement runs, for example, were recorded on 20 Dec 2026 and the worker has changed since. On-chain timestamps are the only proof of when a run happened.

G0.1 (tool versions and a first contract) and G0.9 (funding and the first health checks) were recorded by hand. No script writes them.

Three collections on the demo vault never received a payment: CBNFIBTECMTDUCLUN2GUAOD2MTJ36O4HWBKAENX4CYQSHMJJX3TZUTFY, CAVPKXXR3RLPXUMK7WRJBB7QPQ74GK2NQISOEX2E7T5CFGIXCUV3QD2A and CAJWHY2Y5RQVIFEZTCEHO2KKPAFAO5BT7PG4X6M2O62AQIRQYERTXZDO. Each was opened for a gasless payment from Ethereum Sepolia that no bundler accepted, so nothing was sent to it. They hold no USDC and no invoice in the app lists them. `chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json` has the errors.

Vault code is the first 12 characters of the vault wasm's hash. A file states it, or carries it in its name, or names a vault this repo deployed: `c8738cdd856c` is the demo vault CDAXBRMA and today's code, `15cc1aa8b5f4` the selling vault CBE4MCWS, `784bc0baf173` the first demo vault CA3WDTUV and `d5286a90cc60` the retired CB37XSPU. "Not named in the file" means the run didn't record which vault it used.

| File | Written by | Vault code | Recorded at | Commit that ran it | Commit that added it |
|---|---|---|---|---|---|
| [activity/outside-app-c8738cdd856c.json](activity/outside-app-c8738cdd856c.json) | [`scripts/gates/outside-app.ts`](../scripts/gates/outside-app.ts) | `c8738cdd856c` | 2026-12-25T11:06:18.629Z | `3ddb19a` | `246d459` |
| [blend/oracle-aggregator-c8738cdd856c.json](blend/oracle-aggregator-c8738cdd856c.json) | [`scripts/gates/blend-oracle.ts`](../scripts/gates/blend-oracle.ts) | `c8738cdd856c` | 2026-12-28T13:44:05.844Z | `4c94dac` | `08e4e77` |
| [blend/pool-v2.1.json](blend/pool-v2.1.json) | [`scripts/blend-v21.ts`](../scripts/blend-v21.ts) | not named in the file | 2026-12-28T16:46:31.790Z | `aea14c0` | `not committed yet` |
| [chains/arbitrum-sepolia-fallback-mint-c8738cdd856c.json](chains/arbitrum-sepolia-fallback-mint-c8738cdd856c.json) | [`scripts/gates/fallback-mint.ts`](../scripts/gates/fallback-mint.ts) | `c8738cdd856c` | 2026-12-27T04:51:01.665Z | `4602591` | `9d6a513` |
| [chains/arbitrum-sepolia-income.json](chains/arbitrum-sepolia-income.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `15cc1aa8b5f4` | 2026-12-24T18:19:40.077Z | not stated | `1e4322d` |
| [chains/arbitrum-sepolia-payout-c8738cdd856c.json](chains/arbitrum-sepolia-payout-c8738cdd856c.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-25T00:22:28.526Z | `acf70c4` | `4f1df18` |
| [chains/arbitrum-sepolia-payout.json](chains/arbitrum-sepolia-payout.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `15cc1aa8b5f4` | 2026-12-24T18:19:13.497Z | not stated | `1e4322d` |
| [chains/base-sepolia-income-gasless-c8738cdd856c.json](chains/base-sepolia-income-gasless-c8738cdd856c.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-26T21:43:55.992Z | `9c95597` | `f23f38d` |
| [chains/ethereum-sepolia-income-c8738cdd856c.json](chains/ethereum-sepolia-income-c8738cdd856c.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-26T18:53:55.762Z | `8de6988` | `b7f71ea` |
| [chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json](chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json) | by hand, from the bundler errors that runs of scripts/gates/new-chain.ts printed. No script writes it | `c8738cdd856c` | 2026-12-26T22:35:00.000Z | `b1ac6b7` | `2673755` |
| [chains/ethereum-sepolia-payout-c8738cdd856c.json](chains/ethereum-sepolia-payout-c8738cdd856c.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-25T00:23:05.682Z | `acf70c4` | `9bde23c` |
| [chains/ethereum-sepolia-payout.json](chains/ethereum-sepolia-payout.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `15cc1aa8b5f4` | 2026-12-24T18:18:47.572Z | not stated | `6038288` |
| [chains/polygon-amoy-income-c8738cdd856c-rerun.json](chains/polygon-amoy-income-c8738cdd856c-rerun.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-28T14:40:32.392Z | `9dd5797` | `9260352` |
| [chains/polygon-amoy-income-c8738cdd856c.json](chains/polygon-amoy-income-c8738cdd856c.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-28T13:48:11.892Z | `58cc0bd` | `e141041` |
| [chains/polygon-amoy-payout-c8738cdd856c.json](chains/polygon-amoy-payout-c8738cdd856c.json) | [`scripts/gates/new-chain.ts`](../scripts/gates/new-chain.ts) | `c8738cdd856c` | 2026-12-28T13:47:49.875Z | `58cc0bd` | `e141041` |
| [demo/fund-vault-c8738cdd856c.json](demo/fund-vault-c8738cdd856c.json) | [`scripts/demo/fund-vault.ts`](../scripts/demo/fund-vault.ts) | `c8738cdd856c` | 2026-12-25T00:25:13.407Z | `9bde23c` | `a974dd1` |
| [demo/fund-vault.json](demo/fund-vault.json) | [`scripts/demo/fund-vault.ts`](../scripts/demo/fund-vault.ts) | not named in the file | 2026-12-24T08:41:05.490Z | not stated | `7289a45` |
| [deploy/vault-15cc1aa8b5f4.json](deploy/vault-15cc1aa8b5f4.json) | [`scripts/deploy.ts`](../scripts/deploy.ts) | `15cc1aa8b5f4` | 2026-12-24T17:59:35.531Z | not stated | `bd46929` |
| [deploy/vault-c8738cdd856c-CD557YTM.json](deploy/vault-c8738cdd856c-CD557YTM.json) | [`scripts/deploy.ts`](../scripts/deploy.ts) | not named in the file | 2026-12-25T14:00:46.036Z | `f5b0364` | `6d447f1` |
| [deploy/vault-c8738cdd856c.json](deploy/vault-c8738cdd856c.json) | [`scripts/deploy.ts`](../scripts/deploy.ts) | `c8738cdd856c` | 2026-12-25T00:12:15.158Z | `5431fbd` | `8cbd5e6` |
| [deploy/vault-d5286a90cc60.json](deploy/vault-d5286a90cc60.json) | [`scripts/deploy.ts`](../scripts/deploy.ts) | `d5286a90cc60` | 2026-12-24T17:18:44.699Z | not stated | `ca55dd2` |
| [gate-zero/G0.1.json](gate-zero/G0.1.json) | by hand, with the Stellar CLI and HTTP checks. No script writes it | not named in the file | 2026-12-20T12:10:48.874Z | not stated | `23cb675` |
| [gate-zero/G0.2.json](gate-zero/G0.2.json) | [`scripts/gates/g02-vault-position.ts`](../scripts/gates/g02-vault-position.ts) | `784bc0baf173` | 2026-12-20T12:01:46.913Z | not stated | `0bdeb2c` |
| [gate-zero/G0.3.json](gate-zero/G0.3.json) | [`scripts/gates/g03-cctp-out.ts`](../scripts/gates/g03-cctp-out.ts) | `784bc0baf173` | 2026-12-20T12:03:50.875Z | not stated | `a874053` |
| [gate-zero/G0.4-fast.json](gate-zero/G0.4-fast.json) | [`scripts/gates/g04-cctp-in.ts`](../scripts/gates/g04-cctp-in.ts) | not named in the file | 2026-12-20T12:08:52.063Z | not stated | `5fb2880` |
| [gate-zero/G0.4-standard.json](gate-zero/G0.4-standard.json) | [`scripts/gates/g04-cctp-in.ts`](../scripts/gates/g04-cctp-in.ts) | not named in the file | 2026-12-20T12:24:46.908Z | not stated | `193b824` |
| [gate-zero/G0.5.json](gate-zero/G0.5.json) | [`scripts/gates/g05-muxed-contract.ts`](../scripts/gates/g05-muxed-contract.ts) | `784bc0baf173` | 2026-12-20T12:04:58.490Z | not stated | `99099b5` |
| [gate-zero/G0.6.json](gate-zero/G0.6.json) | [`scripts/gates/g06-borrow-and-burn.ts`](../scripts/gates/g06-borrow-and-burn.ts) | `784bc0baf173` | 2026-12-20T12:04:35.015Z | not stated | `ca44fe0` |
| [gate-zero/G0.7.json](gate-zero/G0.7.json) | [`scripts/gates/g07-allocate.ts`](../scripts/gates/g07-allocate.ts) | `784bc0baf173` | 2026-12-20T12:07:22.228Z | not stated | `978bd62` |
| [gate-zero/G0.8.json](gate-zero/G0.8.json) | [`scripts/gates/g08-oracle.ts`](../scripts/gates/g08-oracle.ts) | not named in the file | 2026-12-20T12:02:54.564Z | not stated | `6ad1c15` |
| [gate-zero/G0.9.json](gate-zero/G0.9.json) | by hand, with the Stellar CLI and HTTP checks. No script writes it | not named in the file | 2026-12-20T13:12:03Z | not stated | `23cb675` |
| [gate-zero/funding.json](gate-zero/funding.json) | [`scripts/gates/fund.ts`](../scripts/gates/fund.ts) | not named in the file | 2026-12-20T12:00:02.542Z | not stated | `0bdeb2c` |
| [passkeys/passkey-owner-c8738cdd856c.json](passkeys/passkey-owner-c8738cdd856c.json) | [`scripts/gates/passkey-owner.ts`](../scripts/gates/passkey-owner.ts) | `c8738cdd856c` | 2026-12-28T11:37:53.457Z | `cb36a7a` | `80f5ce7` |
| [payments/credit-limit.json](payments/credit-limit.json) | [`scripts/gates/credit-limit.ts`](../scripts/gates/credit-limit.ts) | not named in the file | 2026-12-24T00:56:57.673Z | not stated | `0b7d9ae` |
| [payments/payment-from-credit.json](payments/payment-from-credit.json) | [`scripts/gates/payment.ts`](../scripts/gates/payment.ts) | not named in the file | 2026-12-24T00:56:05.184Z | not stated | `2301708` |
| [payments/schedule-wallet-consent-c8738cdd856c.json](payments/schedule-wallet-consent-c8738cdd856c.json) | by hand, in a browser wallet on the deployed app, read back from the API. No script writes it | `c8738cdd856c` | 2026-12-27T20:30:00.000Z | not stated | `98bdba9` |
| [payments/scheduled-run-c8738cdd856c.json](payments/scheduled-run-c8738cdd856c.json) | [`scripts/gates/scheduled-run.ts`](../scripts/gates/scheduled-run.ts) | `c8738cdd856c` | 2026-12-25T00:27:17.477Z | `e8ddcf9` | `748b28d` |
| [payments/scheduled-run.json](payments/scheduled-run.json) | [`scripts/gates/scheduled-run.ts`](../scripts/gates/scheduled-run.ts) | not named in the file | 2026-12-24T18:31:34.613Z | not stated | `438b0a1` |
| [payments/stellar-transfer-c8738cdd856c.json](payments/stellar-transfer-c8738cdd856c.json) | [`scripts/gates/stellar-transfer.ts`](../scripts/gates/stellar-transfer.ts) | `c8738cdd856c` | 2026-12-25T20:39:38.142Z | `c6a5112` | `ffffa4b` |
| [payments/three-plans-c8738cdd856c.json](payments/three-plans-c8738cdd856c.json) | [`scripts/gates/three-plans.ts`](../scripts/gates/three-plans.ts) | `c8738cdd856c` | 2026-12-25T00:25:51.352Z | `a974dd1` | `25db5b2` |
| [payments/three-plans.json](payments/three-plans.json) | [`scripts/gates/three-plans.ts`](../scripts/gates/three-plans.ts) | `15cc1aa8b5f4` | 2026-12-24T18:36:09.098Z | not stated | `8c9407e` |
| [payments/withdraw-collateral-c8738cdd856c.json](payments/withdraw-collateral-c8738cdd856c.json) | [`scripts/gates/withdraw-collateral.ts`](../scripts/gates/withdraw-collateral.ts) | `c8738cdd856c` | 2026-12-25T20:35:29.616Z | `cd43caf` | `258ef22` |
| [refusals/vault-15cc1aa8b5f4.json](refusals/vault-15cc1aa8b5f4.json) | [`scripts/gates/refusals.ts`](../scripts/gates/refusals.ts) | `15cc1aa8b5f4` | 2026-12-24T18:57:29.251Z | not stated | `ccbde94` |
| [refusals/vault-c8738cdd856c.json](refusals/vault-c8738cdd856c.json) | [`scripts/gates/refusals.ts`](../scripts/gates/refusals.ts) | `c8738cdd856c` | 2026-12-25T00:28:07.989Z | `748b28d` | `2940611` |
| [rent/2026-12-24.json](rent/2026-12-24.json) | [`scripts/extend-ttl.ts`](../scripts/extend-ttl.ts) | not named in the file | 2026-12-24T00:30:23.144Z | not stated | `ecd0721` |
| [rent/extend-2026-12-24T1743Z.json](rent/extend-2026-12-24T1743Z.json) | [`scripts/extend-ttl.ts`](../scripts/extend-ttl.ts) | `784bc0baf173`, `d5286a90cc60` | 2026-12-24T17:43:20.722Z | not stated | `7588b77` |
| [settlement/in-crash-twice.json](settlement/in-crash-twice.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:06:54.839Z | `6d447f1` | `d8524eb` |
| [settlement/in-fast.json](settlement/in-fast.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:07:22.047Z | `6d447f1` | `0596a39` |
| [settlement/in-settled-by-others.json](settlement/in-settled-by-others.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:05:57.379Z | `6d447f1` | `0596a39` |
| [settlement/in-standard.json](settlement/in-standard.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:26:41.600Z | `6d447f1` | `64d754b` |
| [settlement/out-crash-after-burn.json](settlement/out-crash-after-burn.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:03:08.524Z | `6d447f1` | `0596a39` |
| [settlement/out-never-sent.json](settlement/out-never-sent.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:05:23.733Z | `6d447f1` | `0596a39` |
| [settlement/out-own-relay-crash.json](settlement/out-own-relay-crash.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:04:11.884Z | `6d447f1` | `0596a39` |
| [settlement/out-two-workers.json](settlement/out-two-workers.json) | [`scripts/gates/settlement.ts`](../scripts/gates/settlement.ts) | not named in the file | 2026-12-25T14:02:23.487Z | `6d447f1` | `0596a39` |

This table is generated by `pnpm evidence:index` (`scripts/evidence-index.ts`).
