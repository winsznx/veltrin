This build has fixed limits, set in the code, and the app's **Limits** page lists the same ones. Most exist because Veltrin is a testnet product that pays for some things on your behalf, like the demo payer and the worker's relays, and keeps those costs bounded.

Some features are also held back on purpose, so the payment path could be finished and measured first. They're listed at the end.

## Limits of this build

| Limit | Value | What it means |
| --- | --- | --- |
| Networks | Testnet only | Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. No real money moves. |
| Collateral | XLM | One collateral asset, held in one Blend pool and sold on Soroswap. Credit is in USDC. |
| Payouts | Four EVM testnets | Payments go to Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy. |
| Income | Four EVM testnets | Invoices are paid from Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, or as a direct USDC transfer on Stellar to the invoice's address. |
| Quotes | 2 minutes | Sign within two minutes or ask for a new quote. A quote can be paid once. |
| Demo payer | 5 USDC a payment | It pays demo invoices of up to 5 USDC from Base, at most 5 USDC a day to any one vault, and 30 USDC a day in total. |
| Direct payouts | From 1 USDC | For a payout signed outside the app, the worker pays to relay it only from 1 USDC, and at most 5 times a vault in any 24 hours. |
| Fallback mint | Base and Arbitrum Sepolia | The worker's own gasless mint, for a payout Circle's forwarder hasn't delivered in two minutes, has a recorded run on [Arbitrum Sepolia](/records/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json), where the payout allowed the forwarder no fee and the worker minted once the two minutes were up. The run on [Base Sepolia](/records/settlement/out-own-relay-crash.json) had Circle's forwarding off, so the worker minted with no wait. There's none on Polygon PoS Amoy. Pimlico [refuses it](/records/chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json) on Ethereum Sepolia, so payouts there rely on Circle's forwarder. |
| Writes | 12 a minute | Requests that write are limited to a burst of 6, then 12 a minute per client. |
| Reads | 120 a minute | Requests that read are limited to a burst of 60, then 120 a minute per client. |
| Signing | Stellar wallet or passkey | Owners sign with a Stellar wallet, or with a passkey for a smart account. There are no API keys or webhooks. |
| Fee relay | 1 XLM a call | Veltrin's fee account pays a passkey account's fees, at most 1 XLM for one call and 100 XLM a day in all, and at most 30 calls an hour for one contract. Each client may send a burst of 4 calls, then 6 a minute. |
| Starter XLM | 20 XLM, once | Veltrin's fee account sends 20 testnet XLM once to each passkey account made on /start, at most 400 XLM a day in all, and none while it holds less than 1,000 XLM. On testnet only. Past either, send testnet XLM to the account from any wallet that can pay a contract address. |
| Automatic runs | Passkey accounts only | Veltrin's [scheduler key](/docs/security#the-scheduler-key) can repay debt once a day or pay a schedule from cash, under a rule the owner adds and can remove. Vaults a Stellar account owns have neither. |
| Audits | None yet | No third party has audited any of Veltrin's contracts. The newest is the [vault policy](/docs/security#the-vault-policy-is-new-and-not-audited), which enforces the limits on automatic repayment and passkey schedules. |
| Commerce | Invoices only | No carts, products or refunds. |

### Chains

A chain is offered only once a payout or a payment from it is in the evidence. The chain registry names each proof, and the pay screen, checkout and receipts read from it.

| Chain | Payouts | Income |
| --- | --- | --- |
| Base Sepolia | [proof](/records/gate-zero/G0.3.json) | [proof](/records/gate-zero/G0.4-fast.json) |
| Arbitrum Sepolia | [proof](/records/chains/arbitrum-sepolia-payout.json) | [proof](/records/chains/arbitrum-sepolia-income.json) |
| Ethereum Sepolia | [proof](/records/chains/ethereum-sepolia-payout.json) | [proof](/records/chains/ethereum-sepolia-income-c8738cdd856c.json) |
| Polygon PoS Amoy | [proof](/records/chains/polygon-amoy-payout-c8738cdd856c.json) | [proof](/records/chains/polygon-amoy-income-c8738cdd856c.json) |

A chain is offered for a direction only once a real transfer on it is on record, and each of these is. [Chains and testnet](/docs/chains-and-testnet) covers each chain.

### The demo payer

The demo payer is a testnet Base key the API holds, so a visitor with no Base funds can pay an invoice and watch it land. Its caps count the last 24 hours, not a calendar day.

- Up to 5 USDC a payment. A larger invoice gets "the demo payer sends at most 5 USDC. Make an invoice for less".
- Up to 5 USDC a day for each vault, however many invoices it opens.
- Up to 30 USDC a day across every vault.

The app's **Status** page shows what's left today. [What happens when something fails](/docs/when-something-fails#the-demo-payer-is-out-for-the-day) lists what it says when it can't pay.

### Payouts made outside the app

Anyone can sign a payout straight to their own vault without the app. The worker finds those on chain and follows them like any other, but relaying the mint itself costs it gas. So it relays one only from 1 USDC, and at most 5 times a vault in any 24 hours. Circle's forwarder still delivers most payouts without the worker. One the worker won't relay shows the reason on its receipt, and anyone holding Circle's attestation can still finish it. The worker keeps looking, and marks it delivered once somebody does. Payouts made in the app have no such limit.

### Rate limits

Each client gets a bucket of requests that refills at a steady rate. Writes, meaning every `POST`, get a burst of 6 and then one every five seconds, 12 a minute. Reads get a burst of 60 and then 120 a minute. A request over the limit gets a 429 with a `retry-after` header and "too many requests. Try again in N seconds". A vault's position is cached for 5 seconds, so polling it faster doesn't show anything new.

## Amounts and windows

These come from the API's checks, and each refusal names the field.

| What | Limit |
| --- | --- |
| One payment, invoice or scheduled run | Above zero and at most 1,000,000 USDC |
| Payout precision | Six decimals, since CCTP carries six and Stellar USDC has seven |
| Signing a vault change, such as a deposit or repayment | Within 5 minutes of asking for it |
| Confirming or cancelling a schedule | Within 10 minutes |
| A schedule's cadence | Every 1, 7, 14 or 30 days |
| A scheduled run | Open for 3 days, or until the next run is due if that's sooner, then skipped and never paid late |
| An invoice nobody opens | Dropped after a day |
| An invoice title | 1 to 80 characters |
| A schedule memo | 1 to 120 characters |
| Your health floor | Above the pool's own minimum of 1.0000100, and 1.25 unless you change it |
| A request body | 64 KB |
| The vault's owner | A Stellar account, or a smart account running the code Veltrin supports |
| Automatic repayment's cap | Above zero and at most 1,000,000 USDC, repaid at most once a day |

## Held back

These are planned and left out on purpose.

| Feature | For now |
| --- | --- |
| Batch payments | One recipient per payment. |
| Contacts | Recipients are EVM addresses, typed or pasted. |
| Commerce | Invoices only, no carts, products or refunds. |
| Developer tools | No API keys or webhooks. The [API](/docs/api) is open for reads. |
| Portfolio detail | Home shows the vault's totals, not a history of each position. |

[Security](/docs/security) covers what the contracts and the API refuse.
