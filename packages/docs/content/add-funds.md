Your vault holds two kinds of money, and each one does a different job. XLM you add is pledged as collateral in the Blend pool, so you can borrow USDC against it or sell some of it to pay a bill. USDC you add is cash, which pays without debt and without selling anything.

Both come from your own Stellar wallet, through **Add funds**, in one transaction you sign. You need a vault first. See [Open a vault](/docs/open-a-vault).

## What each one lets you do

| You add | Where it goes | What it lets you do |
| --- | --- | --- |
| XLM | Into the Blend pool, in your vault's name | Borrow USDC against it, up to a health floor of 1.25. Sell some of it on Soroswap to pay. It stays yours, and you can take it back while health allows and the pool has enough XLM that others haven't borrowed. |
| USDC | Into the vault itself, as cash | Pay with no debt and no sale. Repay what you borrowed. Take it back out at any time. |

XLM is the only collateral this build takes. [Limits](/docs/limits) lists what else is held back.

Right before a 2 USDC payment on 28 Dec 2026, the earlier demo vault held 1,990.0000000 XLM in the pool ([record](/records/payments/three-plans-c8738cdd856c.json)). After its funding run the same day, with 34.9456410 USDC of cash and 25.4467369 USDC of debt, it still had 31.5532656 USDC of credit left at a health of 7.3273192 ([record](/records/demo/fund-vault-c8738cdd856c.json)). [Fund a payment](/docs/fund-a-payment) explains how a payment draws on each.

## Add XLM as collateral

1. Open [Add funds](/app/fund) with **Add funds** at the top of **Credit**, or with **Add funds yourself** under **Receive** in the top bar. On **Home**, an empty vault shows an **Add funds** button, and **Credit** shows **Add XLM** when nothing is pledged or borrowed.
2. Under **Add XLM as collateral**, type how much to pledge in **Amount**. There's no maximum button here, because the app can't read your wallet's balance.
3. Tap **Add XLM**. The button shows "Checking it against the vault" while Veltrin's API builds the transaction and simulates it, then "Waiting for your wallet".
4. Approve it in your wallet. The button shows "Sending to Stellar".
5. When a ledger includes it, the card says "Add collateral: done." with a link to the transaction. If Stellar accepted it and no ledger has included it yet, it says "Add collateral: sent, waiting for the ledger."

The transaction calls the vault's `deposit`. In that one call, the XLM moves from your account to the vault and on into the pool as the vault's collateral. The demo vault's first XLM deposit, 2,000 XLM on the current code, is [`a51eea69`](https://stellar.expert/explorer/testnet/tx/a51eea69bff819c097006fb0582d93a3ffea68b484dc187f71615a4c36f7557b) ([record](/records/gate-zero/G0.2.json)).

Keep some XLM in your account as well. Every transaction you sign pays its network fee from your account, not from the vault.

## Add USDC as cash

1. On [Add funds](/app/fund), under **Add USDC as cash**, type the amount.
2. Tap **Add USDC** and approve it in your wallet.
3. The card says "Add cash: done." with a link to the transaction.

You need Circle's USDC on Stellar testnet in your wallet for this. The transaction is a plain USDC transfer from your account to the vault. The vault counts every USDC it holds beyond its reserve as cash, so the transfer adds to your cash the moment it lands. That's how the earlier demo vault was topped up with 33.9896051 USDC in [`12b197bf`](https://stellar.expert/explorer/testnet/tx/12b197bf1d238da722825cbb5e2a03dfe0820c591245919e1a79bf9dd97edc32), after which its cash read 40.0000000 ([record](/records/demo/fund-vault-c8738cdd856c.json)).

The card under the two forms, **Get paid in USDC**, opens [Get paid](/app/receive). That's the way to bring in USDC from Base, Arbitrum, Ethereum or Polygon, with an invoice that splits by your rule when it lands. See [Get paid with an invoice](/docs/get-paid-with-an-invoice).

## Typing an amount

Amounts work the same way in both forms.

- Up to 7 decimal places, which is as precise as Stellar amounts go.
- Commas are dropped, so 1,000 reads as 1000.
- The amount has to be above zero.

While you can't sign, the inputs and buttons stay off. On the demo vault, the cards say "The demo vault is watch-only. Connect your own wallet to sign."

## Sending to the vault address

The panel beside the forms, **Your vault on Stellar**, shows your vault's address, a QR code of it, a copy button and **See it on stellar.expert**. Its note says "This is a contract address. Only a wallet that can send to contracts can pay it directly, so use the buttons here: they move funds through the vault and count them right away."

- USDC that another Stellar wallet sends straight to this address counts as cash as soon as it lands, the same as **Add USDC**.
- This is an address on Stellar. USDC on Base, Arbitrum, Ethereum or Polygon can't be sent to it. Use an invoice instead.

Only add XLM with **Add XLM**. XLM sent straight to the vault address isn't pledged, because only `deposit` puts XLM into the pool, so it doesn't count toward your credit. The app has no button that sends it back.

## What changes after

The app reads your vault again after every transaction you send, so the new amounts show without a reload.

- Overview's headline changes with what you hold. With cash and no XLM, it reads "You have" your cash "USDC to pay with. Add XLM to pay from credit too." Once XLM is pledged, it reads "You can pay up to" an amount "USDC today and keep all" your XLM.
- On [Pay](/app/pay/new), **What the vault can pay** shows **Available cash**, **Available credit** and **Health now**.
- [Credit](/app/credit) shows your debt, credit, cash and reserve, your health against the floor, and each collateral asset with its price checks.

"Pay up to" is your cash plus the credit you can use, less room for Circle's fee on a payment to Base, rounded down to the six decimals Circle carries. When the price checks pause new credit, it counts cash only. [Prices and health](/docs/prices-and-health) explains the checks and the floor.

To take money back out, see [Repay and withdraw](/docs/repay-and-withdraw).

## If it doesn't go through

Nothing moves until you approve in your wallet. When a message comes from Veltrin's API, the app shows the API's own sentence with its first letter capitalized.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Enter an amount." | The field is empty. | Type an amount. |
| "Use a number with up to 7 decimal places, like 25 or 12.5." | The amount has letters, a sign, or more than 7 decimals. | Type a plain number. |
| "The amount has to be above zero." | The amount is 0. | Type more than 0. |
| "The network would refuse this right now. Check the amount and try again" | The API simulated the transaction against the ledger and it would fail, so it gave you nothing to sign. An account holding less XLM or USDC than the amount is one cause. | Check your wallet's balance and type less. |
| "This transaction wasn't prepared here or has expired. Ask for a new one" | More than five minutes passed between the API building the transaction and you signing it, or this exact transaction was already sent. | Tap **Add XLM** or **Add USDC** again for a fresh transaction. |
| "The network ran it and it failed, so nothing changed. Transaction" followed by its hash | A ledger ran it and it failed. The network fee is spent, and nothing else moved. | Open the hash on stellar.expert to see why. |
| "The network did not accept it. Nothing changed. Ask for a new transaction and try again" | Stellar refused it when the API sent it. | Try again. |
| "Your vault didn't load" | The app couldn't read your vault. The reason shows underneath. | Tap **Try again**. |

Your wallet's own refusals, such as "You closed the wallet without signing. Nothing was sent.", are explained in [Open a vault](/docs/open-a-vault#in-your-wallet). The vault contract refuses an amount of zero or less with `InvalidAmount` ([record](/records/refusals/vault-c8738cdd856c.json)), but the app and the API both stop that before anything is signed.
