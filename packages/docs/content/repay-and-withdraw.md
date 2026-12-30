What's in your vault stays yours, and you can take it back at any time health allows. From the Credit screen you can pay back what you borrowed, turn the reserve into spendable cash, send cash to your wallet, and withdraw the XLM you pledged. Each one is a single transaction you sign in your wallet.

Repaying by hand is optional. Your income rule already repays debt from each payment you get. See [Your income rule](/docs/your-income-rule).

## Where to find it

Open [Credit](/app/credit) from the menu. Its headline reads "You owe" your debt "USDC at" the pool's yearly rate "a year.", with "Income repays it by your rule, and you can repay from cash at any time." With no debt, it reads "You owe nothing. Your credit is ready."

Below that are four figures, **Total debt**, **Available credit**, **Cash** and **Reserve**, then a **Health** card and your **Collateral**. The four actions sit under **Move money**. Each one has an **Amount** field and a button that reads "Up to" with the most you can move, and fills it in.

If you've pledged nothing and owe nothing, the screen says "Nothing pledged, nothing borrowed" with an **Add XLM** button instead. See [Add funds](/docs/add-funds).

The **Health** card shows your health against your floor of 1.25, with **Well above your floor**, **Close to your floor** or **Under your floor**. With debt, it also says how far XLM can fall, as "XLM can fall" a percentage "before health reaches your floor, if the debt stays at" your debt. With none, it says "No debt, so nothing can be liquidated." [Prices and health](/docs/prices-and-health) explains how health is worked out.

## Repay debt

1. Under **Repay debt**, type how much to repay, or tap the **Up to** button. It fills in your debt or your cash, whichever is smaller.
2. Tap **Repay**. The button shows "Checking it against the vault", then "Waiting for your wallet".
3. Approve it in your wallet. When a ledger includes it, the card says "Repay debt: done." with a link to the transaction.

The card explains it as "Pays the pool from the vault's cash. Health goes up and interest stops on what you repay." It repays from cash only, never from the reserve. If you owe nothing, the card says "Nothing to repay." If there's no cash, it says "There's no cash in the vault to repay with. Add USDC or wait for income." To repay from the reserve, [move it to cash](#move-the-reserve-to-cash) first.

The vault never repays more than it owes at the moment the transaction runs, even if a transaction asks for more. In the demo vault's first gate run, a repayment of 4 USDC in [`08c6a2a0`](https://stellar.expert/explorer/testnet/tx/08c6a2a0ed00b782c9f77e4c54e8b6d8dea962b66b040830378cafabad6c1829) cut the vault's debt shares in the pool from 100,000,000 to 60,000,001 ([record](/records/gate-zero/G0.2.json)).

Income repays the same way without you signing anything. After two invoices paid into the earlier demo vault on 28 Dec 2026, its debt had gone from 31.1974847 to 25.4467366 USDC ([record](/records/demo/fund-vault-c8738cdd856c.json)).

## Move the reserve to cash

Your income rule sets part of each payment you get aside as a reserve. Payments and repayments don't touch it, so it doesn't count as cash.

1. Under **Move reserve to cash**, type the amount or tap the **Up to** button.
2. Tap **Move to cash** and approve it in your wallet.
3. The card says "Move reserve to cash: done."

The card says "Your rule sets part of each payment in aside. Moving it to cash makes it spendable." The money doesn't leave the vault. It only stops being held back. With an empty reserve, the card says "The reserve is empty. Your rule fills it from income."

## Withdraw cash

1. Under **Withdraw cash**, type the amount or tap the **Up to** button.
2. Tap **Withdraw USDC** and approve it in your wallet.
3. The card says "Withdraw cash: done."

The card says "Sends USDC from the vault to your wallet. Health doesn't change, but your next payment leans more on credit." The USDC goes to your vault's owner account on Stellar, the one you signed with. It can't send the reserve. To take that out too, move it to cash first. With no cash, the card says "There's no cash in the vault."

Your account has to be able to hold USDC. If it can't, for example because it has no USDC trustline, the transfer fails and nothing moves.

## Withdraw collateral

1. Under **Withdraw collateral**, type how much XLM to take back, or tap the **Up to** button for everything pledged.
2. Read the line under the amount. With debt, it estimates your health after the withdrawal.
3. Tap **Withdraw XLM** and approve it in your wallet.
4. The card says "Withdraw collateral: done."

The card says "Takes XLM out of the pool to your wallet. Less collateral means less credit and lower health." With nothing pledged, it says "No XLM is pledged."

In a recorded run, the earlier demo vault's owner withdrew 10 XLM through the same API calls the card makes, in [`4c2fe481`](https://stellar.expert/explorer/testnet/tx/4c2fe48168604cb584048b93d3b183db7cb7471558185d88becb1b962730821d). Pledged XLM went from 2,000.00 to 1,990.00, health from 46.84 to 46.61 with the debt unchanged, and the 10 XLM reached the owner's wallet ([record](/records/payments/withdraw-collateral-c8738cdd856c.json)).

The line under the amount changes with what you type.

| What the screen says | What it means |
| --- | --- |
| "Health after: about" a number | Health stays at or above your floor. |
| "This would take health to about" a number ", under your 1.25 floor. Payments from credit would stop." | The pool would allow it, but you'd be under your floor, so no new credit until you add XLM or repay. |
| "This would take health to about" a number ", under the pool's limit. The pool will refuse it." | Health would drop below the pool's own limit. Veltrin's API simulates the withdrawal first, so you'll get a refusal and nothing to sign. |

The estimate assumes your health falls in step with the XLM you take out, so treat it as a guide. The pool's own check is the one that counts. With no debt, health doesn't stop you taking out all of it. The pool lends pledged XLM to others, so if most of it were borrowed, a large withdrawal would have to wait until some came back.

## Getting everything out

To empty the vault, go in this order.

1. Add USDC or move the reserve to cash, until your cash covers your debt.
2. Repay the whole debt. Interest accrues by the second, so if a few millionths are left, repay again before you withdraw the XLM.
3. Move what's left of the reserve to cash.
4. Withdraw the cash.
5. Withdraw all your XLM.

Your vault stays on Stellar with nothing in it, at the same address, and you can add funds again later.

## If it doesn't go through

The app checks the amount before anything is built, and Veltrin's API simulates every transaction against the ledger before your wallet sees it. When a message comes from the API, the app shows the API's own sentence with its first letter capitalized.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Enter an amount." | The field is empty. | Type an amount. |
| "Use a number with up to 7 decimal places, like 25 or 12.5." | The amount isn't a plain number, or has more than 7 decimals. | Type a plain number. |
| "The amount has to be above zero." | The amount is 0. | Type more than 0. |
| "That's more than the" amount "available." | You typed more than the **Up to** amount. | Tap the **Up to** button, or type less. |
| "The network would refuse this right now. Check the amount and try again" | The simulation failed, so you got nothing to sign. A withdrawal that takes health under the pool's limit is one cause. | Type less, or repay some debt first. |
| "This transaction wasn't prepared here or has expired. Ask for a new one" | More than five minutes passed before you signed, or this exact transaction was already sent. | Tap the button again for a fresh transaction. |
| "The network ran it and it failed, so nothing changed. Transaction" followed by its hash | A ledger ran it and it failed. The network fee is spent, and nothing else moved. | Open the hash on stellar.expert to see why. |
| "The demo vault is watch-only. Connect your own wallet to sign." | You're watching the demo vault. | Connect your own wallet. |
| "Your credit didn't load" | The app couldn't read your vault. | Tap **Try again**. |

The vault contract refuses these calls on its own too, so even a transaction built outside Veltrin can't take more than is there. Each refusal below was sent to testnet as a real transaction against the earlier demo vault, which runs the same code, and its cash, reserve and rule were the same afterwards ([record](/records/refusals/vault-c8738cdd856c.json)).

| Contract error | When the vault raises it | On testnet |
| --- | --- | --- |
| `InvalidAmount` (1) | An amount of zero or less. | [`ecc2d25b`](https://stellar.expert/explorer/testnet/tx/ecc2d25bf6cd87334b68b49a5913c96b0cc0e9ebc3bfe83d5424cb0cc980833c), withdrawing 0 cash |
| `InsufficientCash` (6) | Repaying or withdrawing more cash than the vault holds outside its reserve. | [`be2d0427`](https://stellar.expert/explorer/testnet/tx/be2d04275877a1bcefcb4a6734286b11577e65caffc1768d4925c012e1a867f7), withdrawing one unit more than the cash |
| `InsufficientReserve` (7) | Moving more than the reserve to cash. | [`6b3027b7`](https://stellar.expert/explorer/testnet/tx/6b3027b709a3f40b878e3d526c9cffb5e5f717d327ddc04d8266cd3b1448df5c), releasing one unit more than the reserve |
| Not the owner | Anyone but the owner calling any of these. | [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82), a stranger withdrawing cash |

A stranger's attempts to withdraw collateral, withdraw cash and borrow from the earlier demo vault failed on testnet the same way ([record](/records/gate-zero/G0.7.json)). [Contracts](/docs/contracts) lists every error the vault can raise.
