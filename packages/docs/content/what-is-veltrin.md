Veltrin is a vault on Stellar that pays people in USDC on Base, Arbitrum, Ethereum or Polygon. You keep XLM in it as collateral and USDC as cash, and when you pay someone you choose how to cover it: from cash, by selling some XLM, by borrowing USDC against the XLM you keep, or a mix of those. When a client pays one of your invoices, the rule you set splits that payment between repaying what you borrowed, a reserve, and your own wallet.

Everything runs on Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy on the other side. No real money moves. The demo vault was funded with test assets claimed from public faucets. [Chains and testnet](/docs/chains-and-testnet) explains what that means for the amounts on screen.

## Who it's for

Veltrin is for someone who gets paid in stablecoins on one chain and is asked to pay on another, and who doesn't want to sell what they hold every time a bill comes in. You can pay from credit against your XLM and let the next payment you receive clear the debt.

Only you need a vault. The person you pay gets USDC at their own address on Base, Arbitrum, Ethereum or Polygon, with no sign-up and no app. A client who pays you opens your invoice link and pays from their own wallet on Base, Arbitrum, Ethereum or Polygon.

## How it works

### Your vault

Your vault is a Soroban contract on Stellar that your account creates in one transaction. Its address follows from your account, so each account has one vault on the current code, and only that account can move money out of it. The vault holds its own position in a Blend pool, which is where your XLM is pledged and where it borrows USDC. A gate run checked that the vault owns its Blend collateral and debt ([record](/records/gate-zero/G0.2.json)).

The demo vault, `CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6`, was created in transaction [`9dffd124`](https://stellar.expert/explorer/testnet/tx/9dffd1240e1194bf9573b10f115d2726af5bd8d360ae3f6884d149c03daee045) on 25 Dec 2026 ([record](/records/deploy/vault-c8738cdd856c.json)). You can watch it at [/demo](/demo) without a wallet.

### Paying someone

You enter who gets paid, how much and on which chain. Veltrin quotes every way the vault could pay it and shows what each plan sells, borrows and costs, and your debt and health before and after. You pick a plan and sign one transaction. The vault sells, borrows and burns the USDC through Circle CCTP in that same call, so if any step fails, nothing is sold, borrowed or sent. A gate run showed a failed burn rolling back the borrow with it ([record](/records/gate-zero/G0.6.json)). Circle then mints the USDC on the destination chain.

On 28 Dec 2026 the demo vault paid 3.000000 USDC to Arbitrum Sepolia by selling 4.1263255 XLM and borrowing 1.5394305 USDC in one Stellar transaction, [`dd49f3a8`](https://stellar.expert/explorer/testnet/tx/dd49f3a8a87fa037dfa008cdd529ebdd5154b1da9836e69e62dc0f64e5f9d954). Circle attested it 5.5 seconds after the burn, and the mint, [`0xb808bd7d`](https://sepolia.arbiscan.io/tx/0xb808bd7d6b4a4a1e9f3386de5f5e269bcedf19e379f5e840d0700d914ea13ba2), landed 3.5 seconds after that ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)).

[Pay someone](/docs/pay-someone) walks through the screens, and [Fund a payment](/docs/fund-a-payment) explains the plans.

### Getting paid

Each invoice gets its own collection address on Stellar. Your client pays from Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, Circle carries the USDC across, and it lands at that invoice's address. Then the vault applies your income rule. Any account can trigger the split, and the split can only send money to your debt, your reserve or you ([record](/records/gate-zero/G0.7.json)).

The demo vault's rule repays debt with 50% of each payment, keeps 20% as reserve and releases 30% to the owner. Its 10 USDC invoice paid from Base on 28 Dec 2026 split 5.000651 USDC to the debt, 2.0002604 to the reserve and 3.0003906 to the owner in transaction [`a99230f8`](https://stellar.expert/explorer/testnet/tx/a99230f8a14752aa1a8a039e1055ae202c71b90d5ba0dd41283ac66ba5a6bfeb). After that invoice and a second one paid from Arbitrum, the vault's debt had gone from 31.1974847 to 25.4467366 USDC without the owner signing the split ([record](/records/demo/fund-vault-c8738cdd856c.json)).

[Get paid with an invoice](/docs/get-paid-with-an-invoice) and [Your income rule](/docs/your-income-rule) cover the steps.

### Following every transfer

A settlement worker follows each payment through its states until it's delivered and, for income, split. Circle's forwarder usually mints the USDC on the other chain. If no mint shows up within two minutes, the worker submits it itself. The worker's own late mint has a recorded run on [Base Sepolia](/records/settlement/out-own-relay-crash.json) and [Arbitrum Sepolia](/records/chains/arbitrum-sepolia-fallback-mint-c8738cdd856c.json), and [/limits](/limits) has its status on each chain. Every payment ends in a receipt with the hashes on both chains, what was sent, what arrived and Circle's fee.

The worker saves each Stellar hash before it sends anything, so a new worker can carry on after a crash. In a run where the worker was killed while delivering a payout itself, the replacement retried the same message and the payout landed once, 56.8 seconds after it was recorded ([record](/records/settlement/out-own-relay-crash.json)). [Receipts and activity](/docs/receipts-and-activity) shows how to read them.

## What only you can do

Every change you make to your vault needs your signature. Veltrin builds the transaction, you see what it does, and you sign it with your Stellar wallet or your passkey. Veltrin's worker applies your income rule to invoice payments, which anyone can do. With a passkey account you can also turn on automatic repayment and payout schedules, which let Veltrin's scheduler key repay your debt or pay one recipient within the cap and period you set, until you remove the rule. The API never holds your key. Its two keys of its own pay network fees and the demo's Base payments, and neither can move a vault's money. A quote never moves money.

When the API was handed a payment signed by an account that isn't the vault's owner, it refused it with "The vault's owner did not sign it", and it refused the same signed payment sent a second time ([record](/records/payments/payment-from-credit.json)). [Security](/docs/security) covers what the API and worker can and can't do.

Veltrin never asks for a seed phrase or a private key. If anything claiming to be Veltrin does, close it.

## What you can do today

- Watch the funded demo vault at [/demo](/demo), with no wallet.
- Connect a Stellar wallet and create your own vault in one transaction, or [start with a passkey](/docs/getting-started#start-with-a-passkey) and no wallet at all.
- Add XLM as collateral and USDC as cash.
- Pay any EVM address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, from cash, a sale, credit or a mix.
- Make invoices that clients pay from Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, and export them as PDF or CSV.
- Set the rule that splits each payment you get between your debt, a reserve and you.
- Pay the same person every 1, 7, 14 or 30 days on a schedule, signing each run, or, with a passkey account, signing once for a schedule that pays from cash.
- With a passkey account, let Veltrin repay your debt from the vault's cash once a day, up to a cap you set and can turn off.
- Open a receipt for every payment and check each hash on a public explorer.
- Repay debt, move the reserve to cash, withdraw cash and withdraw collateral.

## What it doesn't do yet

Veltrin pays one recipient per payment, and recipients are EVM addresses you type or paste. There are no contacts, no API keys or webhooks, and no carts, products or refunds. [/limits](/limits) lists the fixed limits of this build, and [Limits](/docs/limits) explains each one.

## Where to go next

[Getting started](/docs/getting-started) takes you from the demo vault to a vault of your own. If you'd rather check than trust, [Evidence](/docs/evidence) lists every recorded testnet run behind these pages. The [FAQ](/docs/faq) has short answers, and the [Glossary](/docs/glossary) explains the words Veltrin uses.
