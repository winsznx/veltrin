Your income rule is three numbers stored in your vault contract on Stellar. One is the share of each payment that repays your Blend debt, one is the share kept as a reserve, and one is the most an invoice can repay. Whatever is left goes to your own Stellar account. The vault applies the rule to every invoice payment that lands, and only your signature can change it.

You set it on **Rules**, at [/app/rules](/app/rules). Until you do, payments still arrive but wait at their invoice's address, and nothing is split.

## How a payment splits

When a payment lands at an invoice's address, the vault's `allocate` call sweeps it in and divides it in three.

- Repaid debt is the repay share of what arrived. It never goes above what the invoice may still repay under the cap, or above what the vault owes Blend.
- To your reserve is the reserve share of what arrived. It stays in the vault.
- To your wallet is everything else, sent to the vault owner's Stellar account.

Each share is cut down to whole units of USDC on Stellar, which has seven decimals, and the three always add up to exactly what arrived. If you owe nothing, the repay share comes to you. If the transfer to your account fails, for example because your account has no USDC trustline, that part stays in the vault as cash and the contract's event records it as kept. See [Repay and withdraw](/docs/repay-and-withdraw) for moving the reserve and cash out.

The demo vault's rule is 50% to repay, 20% to the reserve, and at most 50 USDC repaid per invoice ([run](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)). On the earlier demo vault, with the same shares, a 10 USDC invoice paid from Base delivered 10.001302 USDC, and the vault split it 5.000651 to repay debt, 2.0002604 to the reserve and 3.0003906 to the owner in [`a99230f8`](https://stellar.expert/explorer/testnet/tx/a99230f8a14752aa1a8a039e1055ae202c71b90d5ba0dd41283ac66ba5a6bfeb) ([run](/records/demo/fund-vault-c8738cdd856c.json)).

### The repay cap counts each invoice

The screens call the cap **Most one payment repays**. The contract counts it for each invoice in total, and remembers what each invoice has repaid so far. An invoice paid in one go repays at most the cap. An invoice paid in several parts repays at most the cap across all of them, so splitting after each part or once at the end repays the same total.

A cap of 0 means income never repays debt, and the whole repay share comes to you.

## Set or change your rule

1. Open **Rules** at [/app/rules](/app/rules). The heading states the rule on the vault now, such as "50% repays debt, 20% goes to reserve, 30% comes to you."
2. Under **Split each payment**, enter **Repays debt** and **Goes to reserve** as percentages, up to two decimals, like 50 or 12.5. Each field shows its value in basis points underneath, and **Comes to you** fills in with the rest.
3. Enter **Most one payment repays** in USDC. The hint says "Above this, the repay share of a payment comes to you instead. At 0, income never repays debt."
4. Check **What each payment does** beside the form. It works out a 10 USDC payment with the contract's own arithmetic and your debt now, and reads "Of each 10.00 USDC that lands: X repays debt, Y goes to your reserve and Z comes to you."
5. Tap **Set the rule** the first time, or **Save the rule** after that. The button stays off until the numbers are valid and differ from the rule on the vault. While it works it reads "Checking it against the vault", "Waiting for your wallet" and "Sending to Stellar".
6. Sign in your Stellar wallet.
7. The form says "Set the income rule: done." with a link to the transaction on Stellar Expert. If Stellar hasn't included it yet, it says "Set the income rule: sent, waiting for the ledger."

Tap **Undo changes** to put the form back to the rule on the vault. The new rule applies to the next payment the vault splits, including any already waiting at an invoice's address.

### Hints under the preview

The preview adds a line when your debt or the cap changes the result.

| What the preview says | What it means |
| --- | --- |
| "You owe nothing right now, so the repay share comes to you." | The vault has no Blend debt. |
| "You owe X USDC, so only that repays. The rest comes to you." | Your debt is smaller than the repay share of a 10 USDC payment. |
| "Repayment stops at X USDC per payment. The rest comes to you." | The cap is smaller than the repay share. |
| "With the most per payment at 0, income never repays debt." | The cap is 0. |

### When the form or the vault refuses

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Enter a percentage, like 50 or 12.5." | A share isn't a number, or has more than two decimals. | Type it again. |
| "That's more than 100%." | One share is over 100. | Lower it. |
| "Repay and reserve add up to X%. Together they can be 100% at most." | The two shares together are over 100. | Lower one of them. |
| "Enter an amount in USDC, like 50." | The cap isn't a number. | Type it again. |
| "USDC on Stellar has 7 decimal places at most." | The cap has more than seven decimals. | Shorten it. |
| "The demo vault is watch-only. Connect your own wallet to change the rule." | You're looking at the demo vault. | Connect the wallet that owns your vault. See [Getting started](/docs/getting-started). |
| "You closed the wallet without signing. Nothing was sent." | You dismissed the wallet. | Tap the button again. |
| "The vault's owner did not sign it" | The wallet that signed doesn't own this vault. | Connect the owner's wallet. |
| "This transaction wasn't prepared here or has expired. Ask for a new one" | More than five minutes passed before it was signed, or it was already sent. | Tap the button again for a fresh one. |
| "The network did not accept it. Nothing changed. Ask for a new transaction and try again" | Stellar refused it when it was sent. | Tap the button again. |

The app checks the numbers before it asks your wallet, so the vault itself never sees a bad rule from the app. A call made straight to the API or the contract is checked again. The API refuses with "repayBps must be a whole number from 0 to 10000", "reserveBps must be a whole number from 0 to 10000" or "repay and reserve together can't be more than 10000 basis points". The contract refuses with `InvalidRule` if the two shares add up to more than 100% or the cap is below 0. That call fails on chain and changes nothing, as in [`7c46eb46`](https://stellar.expert/explorer/testnet/tx/7c46eb46c372e3e813e963ad5655f083505296c99460a51b99b34570f79e778d) ([run](/records/refusals/vault-c8738cdd856c.json)).

## Pause and resume

The card beside the form says **Running** with "Splitting income", or **Paused** with "Not splitting".

1. Tap **Pause the rule**, or **Resume the rule** when it's paused. The button is off until there's a rule, and says "Save a rule first." under it.
2. Sign in your wallet. The card says "Pause or resume the rule: done." once Stellar includes it.

While the rule is paused, the heading reads "Your rule is paused. Income waits until you resume it." and "Payments still arrive. They stay at their invoice address and are split by the rule once you resume." On **Get paid**, the rule card shows "Paused: income waits in the vault".

The vault refuses `allocate` while paused, with `RulePaused`, so a payment that lands stays at its invoice's address. Its receipt waits at **Delivered** while the worker keeps trying. If the rule stays paused or unset for a day, the worker stops trying and the receipt reads **Needs a look** with "allocate has failed for a day, so the rule may be paused or unset", followed by the contract's reason. The money is still at the invoice's address. Once you resume, the worker's sweep, which checks invoice addresses every minute, splits it by your rule and the invoice counts it. See [A straight USDC transfer on Stellar](/docs/get-paid-with-an-invoice#a-straight-usdc-transfer-on-stellar).

## With no rule

Before you set one, the heading reads "No rule yet. Set how each payment you get is split." and "Until there's a rule, income waits at its invoice address and nothing is split." The vault refuses `allocate` with `RuleNotSet`, and payments wait at their addresses exactly as they do while the rule is paused. Saving a rule turns splitting on.

## Who can apply the rule

Anyone can call `allocate` on your vault, not only Veltrin's worker. Nothing the caller passes changes where the money goes, because the rule, your debt and the cap the invoice has left decide it, and the money can only go to the vault, its debt or its owner. This was tested on testnet with an account that isn't the owner ([G0.7](/records/gate-zero/G0.7.json)). When another account delivered and split a payment first, the worker found both transactions and recorded them without sending its own ([run](/records/settlement/in-settled-by-others.json)). See [Security](/docs/security) for what each party can and can't do.

## Taking income back without the rule

The vault has an owner-only `recover` call that moves whatever an invoice's address holds straight to the owner, without applying the rule. It works for any asset, which matters if someone sends the address something other than USDC. The app has no button for it, so it's a call you make to the contract yourself. See [Contracts](/docs/contracts).

## Related pages

- [Get paid with an invoice](/docs/get-paid-with-an-invoice) is where payments come from.
- [Receipts and activity](/docs/receipts-and-activity) shows each payment's split, line by line.
- [Repay and withdraw](/docs/repay-and-withdraw) covers the reserve, cash and the rest of your debt.
- [Prices and health](/docs/prices-and-health) explains the debt your rule repays.
