Every claim in these docs about what Veltrin did on chain comes from a recorded run. Each run is a JSON file written by the script that made it, holding the transaction hashes, amounts and timings it observed on Stellar testnet and the EVM testnets. Every hash in a file can be opened on a public explorer, so you don't have to take the file's word for anything.

This site serves each file at `/records/<path>`. The index of every file, with the script that wrote it, the vault code it ran against and the commit, is [README.md](/records/README.md).

## How to read a record

Files recorded from 25 Dec 2026 on carry `commit`, the commit whose code ran, and `uncommittedChanges`, whether code outside the evidence folder had changes that weren't committed at the time. Older files don't, so the index gives only the commit that wrote each one, which came after the run. Four records were put together by hand, and the index names them. The code that made an older file may differ from that commit's. On-chain timestamps are the only proof of when a run happened.

A file's `unit` says how to read its amounts. Stellar USDC has seven decimals and EVM USDC six, so the same payment can show as `10527330` on one side and `1.052733` on the other.

Vault code is the first 12 characters of the vault wasm's hash, and many file names carry it:

| Vault code | Vault |
|---|---|
| `c8738cdd856c` | Today's vault code: the demo vault, `CAIETK7V...`, on the official Blend v2.1 pool, the earlier demo vault, `CBQNWCZU...`, on the self-deployed v2.1 pool, and before 28 Dec 2026 the one before that, `CDAXBRMA...`, on Blend v2 |
| `15cc1aa8b5f4` | The selling vault, `CBE4MCWS...` |
| `784bc0baf173` | The first demo vault, `CA3WDTUV...` |
| `d5286a90cc60` | The retired vault that can't sell, `CB37XSPU...` |

[Contracts](/docs/contracts#deployed-contracts) lists each vault's full address and what its code does differently. "Not named" below means the run didn't record which vault it used.

Until 28 Dec 2026 every vault used the Blend v2 pool `CAPBMXIQ...`, now retired. When a flow that touches Blend was rerun on Veltrin's own Blend v2.1 pool, its v2 record moved under `v2/` with the same path, such as [v2/gate-zero/G0.2.json](/records/v2/gate-zero/G0.2.json), and the new run took the old path. When the same flows were rerun on the pool from Blend's official v2.1 factory, the self-deployed pool's record was copied under `v2.1-self-deployed/` with the same path, such as [v2.1-self-deployed/gate-zero/G0.2.json](/records/v2.1-self-deployed/gate-zero/G0.2.json), and the new run took the old path again. The index names the pool each file's vaults used.

## What each folder holds

| Folder | What's in it |
|---|---|
| `activity/` | Calls made straight to the vault, outside the app, and how the API listed them |
| `chains/` | The first payouts to Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy and the first income from each. A chain is offered only once a run here proves it |
| `blend/` | Setting up each Blend pool, the oracle that prices it, and the USDC supplied to it |
| `demo/` | Each demo vault's run through the live API, and the earlier ones leaving their retired pools |
| `deploy/` | Every vault deploy: wasm hashes, the commit and CLI they were built with, the upload and deploy transactions, the config |
| `gate-zero/` | The first checks, that each piece works on testnet. The first round was on 20 Dec 2026, before anything was built on it, and those that touch Blend or an invoice were rerun on 28 Dec |
| `passkeys/` | A smart account a passkey signs for, owning a vault |
| `policy/` | The vault policy: what the scheduler key can and can't do, automatic repayment and a schedule |
| `payments/` | Quotes, plans, credit limits and scheduled runs, end to end |
| `refusals/` | Calls each vault must refuse, sent as real transactions |
| `rent/` | Testnet storage rent paid ahead, with each entry's live-until ledger |
| `settlement/` | The worker under crashes, a second worker, and payments settled by someone else |

## Recorded runs

These are the main ones. [The index](/records/README.md) has every file, with the runs kept from the retired pools.

### Activity

| Run | What it proves | Vault code |
|---|---|---|
| [activity/outside-app-c8738cdd856c.json](/records/activity/outside-app-c8738cdd856c.json) | The owner signed a 1 USDC payout to Base straight to the vault, and a stranger's `withdraw_cash` was refused on chain. The deployed API listed both as made outside the app, and the worker followed the payout to its mint: 1.000000 arrived, after a 0.052733 fee | `c8738cdd856c` |

### Chains

| Run | What it proves | Vault code |
|---|---|---|
| [chains/arbitrum-sepolia-late-mint-c8738cdd856c.json](/records/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json) | A payout to Arbitrum Sepolia that Circle's forwarder left for two minutes, then minted by the deployed worker itself, 1.000000 arrived | `c8738cdd856c` |
| [chains/arbitrum-sepolia-fallback-mint-c8738cdd856c.json](/records/chains/arbitrum-sepolia-fallback-mint-c8738cdd856c.json) | A payout to Arbitrum Sepolia sent with Circle's forwarding off, which the deployed worker minted itself with no wait | `c8738cdd856c` |
| [chains/arbitrum-sepolia-payout-c8738cdd856c.json](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json) | A payout to Arbitrum Sepolia, half sold and half borrowed in one transaction: 4.1263255 XLM sold, 1.5394305 USDC borrowed, 3.000000 arrived | `c8738cdd856c` |
| [chains/ethereum-sepolia-payout-c8738cdd856c.json](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json) | A payout to Ethereum Sepolia paid by selling XLM: 6.9974992 XLM sold for 3.1277085 USDC, 3.000000 arrived | `c8738cdd856c` |
| [chains/polygon-amoy-payout-c8738cdd856c.json](/records/chains/polygon-amoy-payout-c8738cdd856c.json) | A payout to Polygon PoS Amoy paid by selling XLM: 8.1794637 XLM sold for 3.0820544 USDC, 3.000000 arrived | `c8738cdd856c` |
| [chains/arbitrum-sepolia-payout.json](/records/chains/arbitrum-sepolia-payout.json) | The first payout to Arbitrum Sepolia, sold and borrowed in one transaction, 3.000000 arrived | `15cc1aa8b5f4` |
| [chains/ethereum-sepolia-payout.json](/records/chains/ethereum-sepolia-payout.json) | The first payout to Ethereum Sepolia, paid by selling XLM, 3.000000 arrived | `15cc1aa8b5f4` |
| [chains/ethereum-sepolia-income-c8738cdd856c.json](/records/chains/ethereum-sepolia-income-c8738cdd856c.json) | Income from Ethereum Sepolia to an invoice address, paid with an approve and a burn as plain transactions, gas in ETH: 1.000000 sent, 0.999900 arrived, split 0.49995 repaid, 0.19998 reserved and 0.29997 to the owner | `c8738cdd856c` |
| [chains/polygon-amoy-income-c8738cdd856c.json](/records/chains/polygon-amoy-income-c8738cdd856c.json) | Income from Polygon PoS Amoy to an invoice address, with no Circle fee: 1.000000 sent, 1.000000 arrived, split 0.5000000 repaid, 0.2000000 reserved and 0.3000000 to the owner, gas paid in POL | `c8738cdd856c` |
| [v2/chains/polygon-amoy-income-c8738cdd856c.json](/records/v2/chains/polygon-amoy-income-c8738cdd856c.json) | The first Amoy income run, on the retired v2 pool, with the same result. Its `gas.paidIn` says ETH, though the payer paid in POL, which a second v2 run, [v2/chains/polygon-amoy-income-c8738cdd856c-rerun.json](/records/v2/chains/polygon-amoy-income-c8738cdd856c-rerun.json), corrected. The v2.1 run above replaced both | `c8738cdd856c` |
| [chains/arbitrum-sepolia-income.json](/records/chains/arbitrum-sepolia-income.json) | Income from Arbitrum Sepolia to an invoice address: 1.000000 sent, 0.999870 arrived, split 0.499935 repaid, 0.199974 reserved and 0.299961 to the owner | `15cc1aa8b5f4` |

### Blend

| Run | What it proves | Vault code |
|---|---|---|
| [blend/official-pool-v2.1.json](/records/blend/official-pool-v2.1.json) | The pool new vaults use: deployed by Blend's official v2.1 factory, backed on Blend's official testnet backstop and made active, in 9 transactions | No vault ran |
| [blend/oracle-aggregator-c8738cdd856c.json](/records/blend/oracle-aggregator-c8738cdd856c.json) | The oracle-aggregator that prices it, reading Reflector, with its admin set to its own address | No vault ran |
| [blend/pool-v2.1.json](/records/blend/pool-v2.1.json) | The retired pool on Veltrin's own deployment of Blend v2.1's code, in 36 transactions | No vault ran |

### Demo

| Run | What it proves | Vault code |
|---|---|---|
| [demo/round-trip-c8738cdd856c-CAIETK7V.json](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json) | The demo vault on the official v2.1 pool, through `api.veltrin.xyz`: the owner set the rule, paid 1 USDC to Base from credit and debt went from 8.5528 to 9.6054, to the demo payer's own Base address to keep the demo funded, then a 2 USDC invoice the demo payer paid from Base split 1.000131 repaid, 0.4000524 reserved and 0.6000786 to the owner, and debt fell to 8.6053 | `c8738cdd856c` |
| [demo/fund-vault-c8738cdd856c.json](/records/demo/fund-vault-c8738cdd856c.json) | The earlier demo vault, on the retired self-deployed v2.1 pool: 25 USDC to Base from credit, then invoices paid from Base and from Arbitrum, each split by the rule, all through `api.veltrin.xyz`. Debt went from 6.1449 to 31.1975 after the payout and ended at 25.4467 | `c8738cdd856c` |
| [demo/fund-vault.json](/records/demo/fund-vault.json) | An earlier funding run: a deposit, a 25 USDC payment from credit, and a 10 USDC income split by the rule | Not named |

### Deploy

| Run | What it proves | Vault code |
|---|---|---|
| [deploy/vault-c8738cdd856c.json](/records/deploy/vault-c8738cdd856c.json) | The current vault code's upload, and the first demo vault on it, `CDAXBRMA...`, on Blend v2 and since emptied | `c8738cdd856c` |
| [deploy/vault-c8738cdd856c-CD557YTM.json](/records/deploy/vault-c8738cdd856c-CD557YTM.json) | A fresh vault on the same code, `CD557YTM...`, deployed for the settlement reruns | `c8738cdd856c` |
| [deploy/vault-15cc1aa8b5f4.json](/records/deploy/vault-15cc1aa8b5f4.json) | The selling vault's code upload and deploy | `15cc1aa8b5f4` |
| [deploy/vault-d5286a90cc60.json](/records/deploy/vault-d5286a90cc60.json) | The deploy of the vault whose sales fail on chain | `d5286a90cc60` |

### Gate zero

| Run | What it proves | Vault code |
|---|---|---|
| [gate-zero/G0.1.json](/records/gate-zero/G0.1.json) | The tool versions, and a first template contract deployed and read on testnet. Recorded by hand | Not named |
| [gate-zero/funding.json](/records/gate-zero/funding.json) | Two test accounts each bought 100 USDC on the Stellar testnet exchange | Not named |
| [gate-zero/G0.2.json](/records/gate-zero/G0.2.json) | The vault itself owns its Blend collateral and debt: a deposit, a borrow and a repayment, each its own transaction | `c8738cdd856c` |
| [gate-zero/G0.3.json](/records/gate-zero/G0.3.json) | Three payouts from the vault to Base Sepolia. 1.000000 USDC sent, 0.947365 arrived, after Circle's forwarding fee of 0.052635 | `784bc0baf173` |
| [gate-zero/G0.4-fast.json](/records/gate-zero/G0.4-fast.json) | Income from Base Sepolia to an invoice address at fast finality | Not named |
| [gate-zero/G0.4-standard.json](/records/gate-zero/G0.4-standard.json) | The same route at standard finality, with no Circle fee | Not named |
| [gate-zero/G0.5.json](/records/gate-zero/G0.5.json) | A direct USDC transfer to the vault's W address carries its invoice ID, `20261220001`, in the transfer event | `784bc0baf173` |
| [gate-zero/G0.6.json](/records/gate-zero/G0.6.json) | A borrow and burn that failed on chain left the debt exactly as it was, and the retry went through | `c8738cdd856c` |
| [gate-zero/G0.7.json](/records/gate-zero/G0.7.json) | Another account applied the owner's rule and couldn't do anything else: its borrow and withdrawals failed, and allocating again was refused | `c8738cdd856c` |
| [gate-zero/G0.8.json](/records/gate-zero/G0.8.json) | The v2.1 pool's XLM price against RedStone, 21 basis points apart, and Reflector, which the pool reads, at the same price | Not named |
| [gate-zero/G0.9.json](/records/gate-zero/G0.9.json) | How the accounts were funded, and the API's first health checks answering over public HTTPS. Recorded by hand | Not named |

### Passkeys

Chrome's virtual authenticator held the passkey in every one, in a headless browser. No phone or security key has a recorded run yet.

| Run | What it proves | Vault code |
|---|---|---|
| [passkeys/passkey-starter-c8738cdd856c.json](/records/passkeys/passkey-starter-c8738cdd856c.json) | On veltrin.xyz, a passkey account with only the starter XLM made a vault, paid 1 USDC to Base from credit, took in an invoice's income and had its debt repaid by the scheduler key. A second device then recovered the account with the recovery key, and its passkey alone paid 0.1 USDC | `c8738cdd856c` |
| [passkeys/passkey-loop-c8738cdd856c.json](/records/passkeys/passkey-loop-c8738cdd856c.json) | On veltrin.xyz, a passkey account paid 1 USDC to Base from credit with one signature. A 2 USDC invoice paid from Base then repaid half by the owner's rule, with no signature, and all 20 XLM stayed pledged | `c8738cdd856c` |
| [passkeys/passkey-owner-c8738cdd856c.json](/records/passkeys/passkey-owner-c8738cdd856c.json) | A passkey's account created its vault and signed a deposit, cash and a payment to Base | `c8738cdd856c` |

### Policy

The payments and repayments were sent. The refusals in the first two are the network's answers to simulations of signed calls, never sent.

| Run | What it proves | Policy code |
|---|---|---|
| [policy/vault-policy-674f0e440032.json](/records/policy/vault-policy-674f0e440032.json) | The scheduler key alone paid 1 USDC twice, a period apart, and six other calls were refused | `674f0e440032` |
| [policy/vault-policy-repay-674f0e440032.json](/records/policy/vault-policy-repay-674f0e440032.json) | The scheduler key alone repaid 0.3 USDC, and a repayment over the cap, another function and an early one were refused | `674f0e440032` |
| [policy/automatic-repayment-674f0e440032.json](/records/policy/automatic-repayment-674f0e440032.json) | The deployed worker repaid 0.3 USDC under a cap the owner set, and the owner turned it off | `674f0e440032` |
| [policy/scheduled-payout-rule-674f0e440032.json](/records/policy/scheduled-payout-rule-674f0e440032.json) | The deployed worker paid a weekly schedule's first run, 1.000000 arrived on Base, and the owner cancelled it | `674f0e440032` |

### Payments

| Run | What it proves | Vault code |
|---|---|---|
| [payments/three-plans-c8738cdd856c.json](/records/payments/three-plans-c8738cdd856c.json) | One 2 USDC payment to Arbitrum quoted every way: pay 2.0789660 from cash, sell 5.5722887 XLM, borrow 2.0789660 USDC, or sell 2.7861409 XLM and borrow 1.0394830. The owner paid the mix and 2.000000 arrived | `c8738cdd856c` |
| [payments/three-plans.json](/records/payments/three-plans.json) | The same three-way quote and paid mix on the selling vault | `15cc1aa8b5f4` |
| [payments/scheduled-run-c8738cdd856c.json](/records/payments/scheduled-run-c8738cdd856c.json) | A weekly 1 USDC schedule, cash only. The run due 25 Dec was quoted from the schedule and paid, and 1.000000 arrived on Base. A run before the owner confirmed, a stranger's confirmation and a second quote for the run were refused | `c8738cdd856c` |
| [payments/scheduled-run.json](/records/payments/scheduled-run.json) | An earlier run of the same schedule test | Not named |
| [payments/stellar-transfer-c8738cdd856c.json](/records/payments/stellar-transfer-c8738cdd856c.json) | A 1 USDC invoice paid by a straight USDC transfer on Stellar, with nothing reported to Veltrin. The production worker swept it 81 seconds later, split 0.50 repaid, 0.20 reserved and 0.30 to the owner, and the API called the invoice paid | `c8738cdd856c` |
| [payments/withdraw-collateral-c8738cdd856c.json](/records/payments/withdraw-collateral-c8738cdd856c.json) | 10 XLM withdrawn through the deployed API with the Credit screen's request. Pledged XLM went from 2000.0000000 to 1990.0000000 and health from 46.84 to 46.61 | `c8738cdd856c` |
| [payments/payment-from-credit.json](/records/payments/payment-from-credit.json) | A 0.5 USDC payment to Base from credit. A stranger's signature and a second submission of the same quote were refused | Not named |
| [payments/credit-limit.json](/records/payments/credit-limit.json) | On a passkey-owned vault, the modelled credit limit was 1.8782722 USDC. In simulation, the pool accepted a borrow 0.01 under it and refused one 0.01 over it with `Error(Contract, #1205)`, because health would fall below 1 | Not named |

### Refusals

| Run | What it proves | Vault code |
|---|---|---|
| [refusals/vault-c8738cdd856c.json](/records/refusals/vault-c8738cdd856c.json) | Six contract errors and a stranger's `withdraw_cash`, each a failed transaction that left the vault's cash, reserve and rule unchanged | `c8738cdd856c` |
| [refusals/vault-15cc1aa8b5f4.json](/records/refusals/vault-15cc1aa8b5f4.json) | The same calls failing the same way on the selling vault | `15cc1aa8b5f4` |

### Rent

| Run | What it proves | Vault code |
|---|---|---|
| [rent/2026-12-24.json](/records/rent/2026-12-24.json) | The vault and collection code entries extended, with each new live-until ledger | Not named |
| [rent/extend-2026-12-24T1743Z.json](/records/rent/extend-2026-12-24T1743Z.json) | Every code and instance entry due within 60 days extended to 90 days | `784bc0baf173`, `d5286a90cc60` |

### Settlement

These runs used the real worker as its own process and real testnet transfers. A crash means the process was killed. They were recorded on 25 Dec 2026 against a fresh vault on the current code, `CD557YTM...`, under an owner key made for them ([deploy record](/records/deploy/vault-c8738cdd856c-CD557YTM.json)). The production worker doesn't follow that vault, so each run's own workers were the only ones racing for its payments.

| Run | Scenario |
|---|---|
| [settlement/out-two-workers.json](/records/settlement/out-two-workers.json) | A payout with two workers running at once: one burn and one mint |
| [settlement/out-crash-after-burn.json](/records/settlement/out-crash-after-burn.json) | The worker killed after the burn and replaced: one burn and one mint |
| [settlement/out-own-relay-crash.json](/records/settlement/out-own-relay-crash.json) | The worker killed while it delivered a payout itself, then retrying the same message |
| [settlement/out-never-sent.json](/records/settlement/out-never-sent.json) | A burn signed but never sent, reported as not sent once it expired, with the vault unchanged |
| [settlement/in-fast.json](/records/settlement/in-fast.json) | An incoming payment at fast finality, received and divided by the rule |
| [settlement/in-standard.json](/records/settlement/in-standard.json) | An incoming payment at standard finality, with no Circle fee |
| [settlement/in-crash-twice.json](/records/settlement/in-crash-twice.json) | An incoming payment with the worker killed twice, picking up the same two transactions |
| [settlement/in-settled-by-others.json](/records/settlement/in-settled-by-others.json) | A payment delivered and divided by another account. The worker found both transactions and sent none |

[What happens when something fails](/docs/when-something-fails) explains what each of these means for a payment.

## Check a run yourself

Take the paid mix in [payments/three-plans-c8738cdd856c.json](/records/payments/three-plans-c8738cdd856c.json).

1. Open the file and find `burnTx`, `7ac7351e9802828e208f20178205bec603ac9f34710901f5e6ec382d68be3618`, and `mintTx`, `0x39beb1787e0f5138a2a20a4a7e6f0d9f88cb9380d059d164775c8ba3594cde91`.
2. Open the burn on stellar.expert: [`7ac7351e`](https://stellar.expert/explorer/testnet/tx/7ac7351e9802828e208f20178205bec603ac9f34710901f5e6ec382d68be3618). Check it succeeded, that it called `sell_and_pay_out` on the earlier demo vault, `CBQNWCZU...`, and that its events show `sold` with the XLM it sold and `paid_out` with the amount burned and what was borrowed.
3. Open the mint on Arbitrum Sepolia: [`0x39beb178`](https://sepolia.arbiscan.io/tx/0x39beb1787e0f5138a2a20a4a7e6f0d9f88cb9380d059d164775c8ba3594cde91). Check the USDC it minted to the recipient matches `recipientGot`, 2.000000.
4. Compare the plan the file says was chosen, `sell_and_credit`, with the XLM sold and USDC borrowed on chain.

Stellar transactions open at `https://stellar.expert/explorer/testnet/tx/<hash>`. EVM transactions open on the chain's own explorer:

| Chain | Explorer |
|---|---|
| Base Sepolia | `https://sepolia.basescan.org/tx/<hash>` |
| Arbitrum Sepolia | `https://sepolia.arbiscan.io/tx/<hash>` |
| Ethereum Sepolia | `https://sepolia.etherscan.io/tx/<hash>` |
| Polygon PoS Amoy | `https://amoy.polygonscan.com/tx/<hash>` |

A hash that starts with `0x` is on an EVM chain. Any other is on Stellar. To check the code a vault ran, compare its wasm hash with the file's vault code, as [Contracts](/docs/contracts#check-the-code-yourself) shows.

A receipt from the API carries the same links. `GET /receipts/:id` returns each transaction's chain, hash and explorer URL, as [API](/docs/api#an-activity-entry) shows. [Receipts and activity](/docs/receipts-and-activity) walks through one from the app.
