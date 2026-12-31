Short answers to the questions people ask first. Each one links to the page with the full story, and claims about the system link to the recorded testnet run behind them.

## Is this real money?

No. Veltrin runs on Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. Every asset in it is a test asset from a faucet, with no value. Mainnet is off, and no setting turns it on. See [Chains and testnet](/docs/chains-and-testnet#what-testnet-means-for-you).

## Can I try it without a wallet?

Yes. Open [/demo](/demo) to watch the funded demo vault, read-only. You can see its balances, debt, rule, invoices and every receipt, and nothing asks you to sign. See [Getting started](/docs/getting-started#watch-the-demo-vault).

## Which wallets work?

The wallet sheet lists 12 of the 19 Stellar wallets that Stellar Wallets Kit has, with the ones in your browser first. LOBSTR and xBull aren't there, because their packages are GPL-3.0 and AGPL-3.0, which can't ship in Veltrin's Apache-2.0 app. MetaMask isn't there, because its Stellar support signs only on mainnet. HOT Wallet, Ledger, Trezor and WalletConnect need setup this build doesn't have, so a phone wallet that connects only through WalletConnect can't be used. Varial (formerly Freighter) is the one Veltrin has signed with on the deployed app ([record](/records/payments/schedule-wallet-consent-c8738cdd856c.json)), and the rest are marked "Not tested here". Your wallet has to be set to Testnet. See [Getting started](/docs/getting-started#before-you-connect).

## Do I need an account or an email?

No. Your Stellar wallet is the only sign-in. Connecting shares your address and keeps no session on a server. See [Getting started](/docs/getting-started#connect-a-stellar-wallet).

## How many vaults can I have?

One per Stellar account on the current vault code. Its address follows from your account, so you always get the same vault. If you try to create a second, the API answers "This account already has a vault on the current code". See [Open a vault](/docs/open-a-vault).

## Can Veltrin move my money without me?

Only in ways you turn on yourself. Every other change to your vault needs your signature, from your Stellar wallet or your passkey. On a passkey account, automatic repayment and payout schedules let Veltrin's scheduler key make one kind of call without you, repaying your debt from cash or paying one recipient, within the cap and period you chose, until you remove the rule. The API never holds your key. It holds two keys of its own, the fee account's Stellar key, which pays network fees, and the optional demo payer's testnet Base key, and it relays only a transaction it built for you, signed by your account. When a payment signed by another account was sent to it, it answered "The vault's owner did not sign it" and sent nothing ([record](/records/payments/payment-from-credit.json)). See [Security](/docs/security).

## What can anyone else do to my vault?

Any account can apply your income rule to an invoice's address, so income gets split even if Veltrin's worker is down. That call can only send money to your debt, your reserve or you ([record](/records/gate-zero/G0.7.json)). A [stranger account](/docs/glossary#stranger-account) that tried to withdraw an earlier demo vault's cash had its call refused on chain, in [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82) ([record](/records/refusals/vault-c8738cdd856c.json)). See [Security](/docs/security).

## What happens if I lose my wallet?

You lose control of the vault. Your Stellar key is the only thing that controls it, and nothing in Veltrin can recover it or stop someone who has it. Back up your wallet the way it tells you to. See [Security](/docs/security).

## What does the person I pay need?

An address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy that starts with 0x. They don't sign up or install anything, and the USDC arrives at that address. See [Pay someone](/docs/pay-someone).

## What does a client need to pay my invoice?

An EVM wallet in their browser, such as MetaMask or Coinbase Wallet, with test USDC and a little test ETH on Base, Arbitrum or Ethereum Sepolia, or a little test POL on Polygon PoS Amoy. They open your checkout link and sign two transactions. If they don't have one, the demo payer can pay invoices of up to 5 USDC from Base. See [Get paid with an invoice](/docs/get-paid-with-an-invoice).

## Can my client pay from Ethereum or Polygon?

Yes. A 1 USDC payment from Ethereum Sepolia landed in an earlier demo vault on 26 Dec 2026, sent from a plain wallet that paid its own gas ([record](/records/chains/ethereum-sepolia-income-c8738cdd856c.json)). A 1 USDC payment from Polygon PoS Amoy landed on 28 Dec 2026 and arrived in full, with no fee taken by Circle ([record](/records/chains/polygon-amoy-income-c8738cdd856c.json)). A chain is offered for a direction only once a real transfer on it is on record. See [Chains and testnet](/docs/chains-and-testnet).

## Should I sell XLM or borrow against it?

The quote shows you every plan side by side, with what each sells and borrows, what it costs, and your debt and health after it. Selling leaves you with less XLM and no new debt. Borrowing keeps your XLM and adds debt that your income rule repays. One 2 USDC payment to Arbitrum was quoted as paying 2.0789660 from cash, selling 5.5722887 XLM, borrowing 2.0789660 USDC, or selling 2.7861409 XLM and borrowing 1.0394830 ([record](/records/payments/three-plans-c8738cdd856c.json)). See [Fund a payment](/docs/fund-a-payment).

## How long does a payment take?

A payout to Arbitrum on 28 Dec 2026 was attested by Circle 5.5 seconds after the burn on Stellar and minted 3.5 seconds after that ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)), and one to Ethereum on 25 Dec 2026 was attested after 7.9 seconds and minted 11.2 seconds later ([record](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json)). A payout to Polygon PoS Amoy on 28 Dec 2026 was attested 5.5 seconds after the burn and minted 4.2 seconds later ([record](/records/chains/polygon-amoy-payout-c8738cdd856c.json)). An invoice paid from Base was received and split by the rule 16.6 seconds after it was sent ([record](/records/settlement/in-fast.json)). See [Receipts and activity](/docs/receipts-and-activity).

## Why did my quote expire?

A quote is good for two minutes and can be paid once, because prices and your vault can move. After that the API answers "The quote has expired. Ask for a new one". Getting a new quote takes a second. See [Pay someone](/docs/pay-someone).

## How does income repay my debt?

You set a rule in basis points: a share of each payment repays your debt, a share goes to your reserve, and the rest goes to your wallet, with a cap on how much one invoice can repay. When a payment lands, the vault applies it. The demo vault's rule is 50% to debt, 20% to reserve and 30% to the owner, and its 2 USDC invoice from Base split that way ([record](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)). See [Your income rule](/docs/your-income-rule).

## What if Circle doesn't deliver?

Every payout asks Circle's forwarder to mint on the other chain. If no mint shows up within two minutes, Veltrin's worker submits it itself. In a recorded run on Arbitrum Sepolia, a payout asked Circle's forwarder but allowed it no fee, so it had no reason to deliver. The worker waited out the two minutes, then minted it itself, 121 seconds after the payout was recorded ([record](/records/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json)). The worker's mint also has a run on [Base Sepolia](/records/settlement/out-own-relay-crash.json), sent with forwarding off, so the worker minted it with no wait. [/limits](/limits) has the status on each chain. If Circle has no attestation six hours after the burn, the payment's receipt shows "Needs a look". Funds that left your vault are never reported as cancelled. See [What happens when something fails](/docs/when-something-fails).

## What if Veltrin's worker crashes?

The worker saves each Stellar hash before it sends anything, so a new worker carries on where the old one stopped. When it was killed right after a burn and replaced 20 seconds later, the payout still landed once, 28.7 seconds in ([record](/records/settlement/out-crash-after-burn.json)). Runs with two workers, and with the worker killed twice during an income, also paid once. See [Evidence](/docs/evidence).

## Can I pay without using the app?

Yes. You can sign a call straight to your vault from any Stellar tool. Veltrin's API checks, like price checks and the two-minute quote, don't apply then. Only the vault's own rules do. The worker still finds the payout and follows it, and it shows in your activity as "made outside the app" ([record](/records/activity/outside-app-c8738cdd856c.json)). See [Receipts and activity](/docs/receipts-and-activity).

## When does borrowing stop?

When your health would fall below your floor, or when Veltrin can't trust the pool's prices. The API refuses new credit when the pool's price is stale, when RedStone has no fresh price, or when RedStone's price is more than 200 basis points from the pool's. Paying from cash and selling XLM don't depend on those checks. See [Prices and health](/docs/prices-and-health).

## What fees will I pay?

Circle takes a fee on each CCTP transfer, and you see the most it can be before you sign. Each Stellar transaction also costs a small network fee in XLM. A 3.000000 USDC payout to Arbitrum left the vault as 3.078861, and Circle's fee was the difference ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)). See [Fees](/docs/fees).

## Who can see my receipts?

Anyone you give the link to, and anyone who knows your vault's address, since the API lists a vault's receipts, invoices and schedules by its address with no sign-in. Your transactions are public on the testnet ledgers too, and so is your vault's address, so treat all of it as public. See [Receipts and activity](/docs/receipts-and-activity#who-can-see-what).

## Can I delete my data?

Not what's on chain. Payments, deposits and your vault live on Stellar and the EVM testnets, and no one can delete them, Veltrin included. Invoice titles and amounts are kept on Veltrin's server to show the invoice. See [Security](/docs/security).

## Has Veltrin been audited?

No. It runs on testnets only and hasn't had a third-party audit. No one outside the team has run a payment through it yet either. See [Security](/docs/security) and [Limits](/docs/limits).

## How do I check any of this myself?

Every record linked in these docs is served under /records, and every hash in it opens on a public explorer. [/status](/status) shows the API, the worker and Stellar live, and [/sources](/sources) lists every third-party address with its official page. See [Evidence](/docs/evidence).

## Can I ask an AI assistant about Veltrin?

Yes. Veltrin has an MCP server that Claude or ChatGPT can connect to, to search these docs and read live vaults and receipts. See [AI assistants and MCP](/docs/ai-assistants).
