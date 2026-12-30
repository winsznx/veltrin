A schedule pays the same recipient the same amount of USDC on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy every 1, 7, 14 or 30 days, up to a total you set. Who signs each run depends on who owns the vault. On a vault your Stellar account owns, each run opens on its due date and you review its quote and sign it like any other payment. On a vault your passkey account owns, you sign once, and Veltrin's scheduler key pays each run from cash [without asking you again](#on-a-vault-a-passkey-account-owns). Either way a run that isn't paid in time is skipped, never paid late or twice.

Schedules live on **Scheduled payments**, at [/app/pay/scheduled](/app/pay/scheduled), under the heading "Pay on a schedule." Open it with **Scheduled payments** at the top of **Pay**.

## Before you start

- Have a vault of your own with USDC cash in it, and connect the Stellar wallet that owns it, or sign in with its passkey. On a wallet's vault, each run pays from cash unless you let it borrow or sell. On a passkey's vault it pays from cash only. See [Add funds](/docs/add-funds) and [Fund a payment](/docs/fund-a-payment).
- On the demo vault the screen says "Watch-only demo vault. Setting up a schedule takes the vault owner's signature. Connect your own wallet to try it on your vault."

With a wallet, setting up and cancelling a schedule each need it to sign a Stellar transaction with sequence number 0, which the network can never accept. It was first made with a key in a script ([run](/records/payments/scheduled-run-c8738cdd856c.json)), and a browser wallet, Varial (formerly Freighter), has since confirmed and cancelled a schedule on the deployed app ([record](/records/payments/schedule-wallet-consent-c8738cdd856c.json)). A wallet that refuses to sign such a transaction can't confirm a schedule.

## Set up a schedule

1. On **Scheduled payments**, tap **New schedule**.
2. Under **What it pays**, say what the payments are for, such as the invoice they pay. It can be up to 120 characters, and it's shown on every run and receipt.
3. Under **Arrives on**, pick the chain the recipient gets USDC on. Only chains with a proven payout are offered. See [Chains and testnet](/docs/chains-and-testnet).
4. Enter the **Recipient**'s 0x address.
5. Enter what **Each run pays**, in USDC, and **Never more than, in total**, the limit across every run.
6. Under **How often**, pick **Weekly**, **Every two weeks**, **Every 30 days** or **Daily**.
7. Pick **First run, UTC**, which can be today or later, and a **Last run** if you want the schedule to end.
8. With a wallet, leave **Let a run borrow or sell when cash is short** off to pay every run from cash only. Turn it on to let a run use credit or sell XLM. The note under it says "Off, each run pays from cash only. You still review and sign every run."
9. Tap **Sign and save**. The hint above the button says "Your wallet asks you to sign once to confirm the schedule is yours. Nothing is sent and nothing is paid."
10. Sign in your wallet. The schedule appears in the list once Veltrin has checked your signature.

Tap **Cancel** to close the form without saving.

### Why the schedule needs your signature

Anyone can ask Veltrin's API to make a schedule for any vault. Without a check, a stranger could put their own address in front of you as a run to sign. So the API answers with a transaction for the vault's owner to sign. Its data entry carries a digest of the schedule's terms, its sequence number is 0 so the network can never accept it, and its time bound ends ten minutes after it was made. Until the owner's signature on it comes back, the schedule isn't listed and can't be quoted.

In the recorded run, quoting a run before the owner confirmed was refused with "the vault's owner hasn't confirmed this schedule", and a confirmation signed by another account was refused with "the vault's owner did not sign it" ([run](/records/payments/scheduled-run-c8738cdd856c.json)).

### When setting up is refused

The form checks your entries first.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Enter the recipient's address. It starts with 0x and has 40 more characters." | The recipient isn't an EVM address. | Paste the full address. |
| "Enter what each run pays, like 25 or 12.50." | The amount is empty, zero, or has more than six decimals. | Type it again. |
| "The limit has to cover at least one run." | **Never more than, in total** is less than one run. | Raise the limit. |
| "Say what the payments are for, such as the invoice they pay." | **What it pays** is empty. | Fill it in. |
| "The last run can't come before the first." | **Last run** is before **First run, UTC**. | Pick another date. |

Then the API checks the terms and your signature. The app shows its message with the first letter capitalized.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Amount must be above zero and at most 1,000,000 USDC" | Each run is over the cap. | Lower it. |
| "StartsOn can't be in the past" | The first run is before today in UTC. | Pick today or later. |
| "Payouts to X aren't offered: none has been proven yet" | That chain has no proven payout. | Pick another chain. |
| "A passkey account's schedule pays from the vault's cash only: its rule lets Veltrin's scheduler key call pay_out and nothing else" | The vault is owned by a passkey account, and **Let a run borrow or sell when cash is short** is on. | Turn it off. See [On a vault a passkey account owns](#on-a-vault-a-passkey-account-owns). |
| "This vault's owner is a contract Veltrin can't schedule payments for" | The vault is owned by a contract that isn't the smart account Veltrin knows. | Use a vault owned by a regular Stellar account or a passkey account. |
| "You closed the wallet without signing. Nothing was sent." | You dismissed the wallet. | Tap **Sign and save** again. |
| "The vault's owner did not sign it" | Another account signed. | Connect the owner's wallet. |
| "The time to confirm this schedule has passed. Set it up again and sign within 10 minutes" | More than ten minutes passed before signing. | Tap **Sign and save** again and sign sooner. |
| "This schedule is already confirmed" | The signature was sent twice. | Reload the page. |

A schedule that was never confirmed does nothing and isn't listed.

## Your schedule card

Each schedule's card shows the memo as its title and a line such as "1.00 USDC weekly to" the recipient's address "on Base Sepolia". Under it are five facts.

- **Funding** reads "cash only", or "cash, credit or a sale" if you let runs borrow or sell.
- **Each run is signed by** reads "The vault's owner, run by run", or "Veltrin's scheduler key, under the rule the owner added" on a passkey account's vault.
- **Paid so far** reads "X of Y USDC", what the recipient got from the runs paid or on their way, against the limit.
- **A missed run** reads "skipped after 3 days, never paid late".
- **Coming up** lists up to four due dates the limit still has room for. With none left it reads "Ends" and the last date, or "None".

Below that, each due date so far has a status, newest first, and a **Receipt** link once it has a payment.

| Status | What it means |
| --- | --- |
| **Ready to sign** | The run is open now and waits for your signature. |
| **Due now** | The run is open now, and Veltrin's scheduler key pays it. You don't sign it. |
| **On its way** | It's signed and the payment is moving. |
| **Paid** | The recipient got it. |
| **Needs a look** | The payment stopped partway. Open its **Receipt**. See [What happens when something fails](/docs/when-something-fails). |
| **Skipped** | The run closed before anyone paid it. It's never paid late. |
| **Over the limit** | The run is open but would take the schedule past its total limit, so it can't be paid. |

## Pay a run

This is for a vault your Stellar account owns. On a passkey account's vault the scheduler key pays, and the card has no button for a run.

1. On the due date, in UTC, the card shows **Review and sign the 25 Dec 2026 run**, with that run's date. Tap it.
2. The pay screen opens with the quote for that run and the line "Scheduled run due 2026-12-25:" followed by the memo. The schedule fixes the recipient, the amount and the chain, and you can't change them here. With credit off, only the cash plan can be used, and the other plans give "selling is off" and "borrowing is off" as their reasons.
3. Review the plan and tap **Sign and pay X USDC**. Sign in your wallet. A quote has to be signed within two minutes of being given, and **Get a new quote** gets a fresh one for the same run. See [Pay someone](/docs/pay-someone) for the review screen.
4. The app opens the payment at `/app/pay/<id>`. The run reads **On its way**, then **Paid**.

The receipt names the memo and shows "Scheduled run due" with its date. See [Receipts and activity](/docs/receipts-and-activity).

In the recorded run, a weekly 1 USDC schedule, cash only, with a 4 USDC limit, paid its run due 25 Dec 2026. The vault burned 1.0558440 USDC, which included Circle's fee at most of 0.0558440, in [`3249df9f`](https://stellar.expert/explorer/testnet/tx/3249df9f40c1d7bfa59a849deb6ccfde43ffe65c9ba02d023c853d6c27584dee), and 1.000000 arrived on Base Sepolia in [`0x5e45b2ee`](https://sepolia.basescan.org/tx/0x5e45b2eecddefc5dd2b3535ee4258ea50fbc3ae8048c23bb8466e9a5a9974262). It settled 13.6 seconds after it was recorded. A second quote for the same run was refused ([run](/records/payments/scheduled-run-c8738cdd856c.json)). Its receipt is at [/receipt/c429935b-183a-4720-b855-78a72f748089](/receipt/c429935b-183a-4720-b855-78a72f748089).

### How long a run stays open

A run opens on its due date and stays open for three days in UTC, counting the due date. On a daily schedule it's open only on its due date, so a run never overlaps the next one. After that it's **Skipped**. Veltrin never catches up on runs you missed, so nothing is ever paid twice in one period.

Each run is named by its schedule and its due date. When you sign a run's payment, Veltrin claims that run for your quote before sending it, so a second quote for the same run can't be paid. If the network refuses the payment, or the worker later finds its burn expired or failed, the run is released. It stops counting toward the limit and can be quoted again while it's still open. A run whose burn may still land stays claimed.

### The total limit

Runs that are paid or on their way count toward **Never more than, in total**, by what the recipient gets. A run that would take the total past the limit shows **Over the limit** and can't be quoted. **Coming up** only lists runs the limit still has room for.

### When paying a run is refused

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "No run of this schedule is open now. The next is due on" and a date | The run you tried isn't open yet, or it has closed. | Come back on that date. |
| "This schedule has no runs left" | The schedule passed its **Last run**. | Set up a new schedule if you need one. |
| "The run due on" a date, then "is already paid or on its way" | That run has a payment already. | Open its **Receipt**. |
| "This run would take the schedule past its X USDC limit" | Paying it would go over **Never more than, in total**. | Set up a new schedule with a higher limit. |
| "The run due on" a date, then "is already being paid by another quote" | Another quote for the same run was paid first. | Open the run's **Receipt**. |
| "The vault's owner cancelled this schedule" | The schedule was cancelled. | Nothing. Paid runs stay paid. |
| "The vault can't pay this right now." with "the vault does not hold enough cash" among the reasons | The run is cash only and the vault's cash is short. | [Add cash](/docs/add-funds), then go back to **Scheduled payments** and tap the run's button again while it's open. |
| "The quote has expired. Ask for a new one" | More than two minutes passed. | Tap **Get a new quote**. |

For the other reasons a payment can stop, see [Pay someone](/docs/pay-someone) and [What happens when something fails](/docs/when-something-fails).

## Cancel a schedule

1. On the schedule's card, tap **Cancel this schedule**.
2. Read what happens: "No run opens after this, and the schedule leaves this list. Paid runs stay paid. Your wallet signs a message that can never land on chain, so it costs nothing."
3. Tap **Sign to cancel**, or **Keep it** to back out.
4. Sign in your wallet within ten minutes. The schedule leaves the list.

Like the confirmation, the cancellation is a sequence-0 transaction that can never land, and costs no fee. Its data entry names this one schedule, so the signature that confirmed a schedule can't cancel it, and a signature that cancels one schedule can't cancel another. Veltrin stores nothing when you ask to cancel, so a stranger asking again can't replace the transaction you're signing. Once cancelled, the schedule can't be quoted, and its runs that were paid or on their way are unaffected.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "You closed the wallet without signing. Nothing was sent." | You dismissed the wallet. | Tap **Sign to cancel** again. |
| "The vault's owner did not sign it" | Another account signed. | Connect the owner's wallet. |
| "The time to cancel has passed. Ask again and sign within 10 minutes" | More than ten minutes passed before signing. | Tap **Sign to cancel** again. |
| "The transaction differs from the one that was reviewed" | The signed transaction's time bound is further out than Veltrin allows. | Tap **Sign to cancel** again and sign without changes. |
| "This schedule is already cancelled" | It was cancelled already. | Reload the page. |
| "This schedule was never confirmed, so there's nothing to cancel" | The schedule was never signed for, so it never ran. | Nothing. |

## On a vault a passkey account owns

A vault that a smart account owns, such as one you sign for with a passkey, can have a schedule that pays without you signing each run. You sign once, to add a rule to your account that lets Veltrin's scheduler key make that one payment and nothing else: to the same recipient on the same chain, for at most each run's amount plus a fee allowance of three times Circle's current fee, at most once each interval, from the first run's date. The API lists the schedule only once the chain shows that rule.

On each due date, Veltrin's worker pays the run from the vault's cash with the scheduler key alone, and the API's fee relay pays the network fee. Such a schedule pays from cash only, so it never borrows or sells. To cancel it, you sign the removal of the whole rule, and nothing can pay under it after that. The schedule's total limit and last run are kept by the API, not by the rule, so removing the rule is what stops it for good.

The contract that holds the scheduler key to those limits is Veltrin's own vault policy. It's new and [no one outside Veltrin has audited it](/docs/security#the-vault-policy-is-new-and-not-audited), and the screen says so before you sign.

Set it up on the same screen as above. Your passkey asks you to sign "Add this schedule to your account", and **Sign to cancel** removes the rule. Home and the schedule's card say the scheduler key pays each run. The app's screens have no recorded run from a phone yet. Through the API, a recorded run set up a weekly 1 USDC schedule to Base Sepolia, the worker paid its first run on its own, 1.000000 arrived, and the owner cancelled it ([record](/records/policy/scheduled-payout-rule-674f0e440032.json)). [Contracts](/docs/contracts#the-vault-policy) explains the rule's limits.

## Related pages

- [Pay someone](/docs/pay-someone) covers the review screen each run uses.
- [Fund a payment](/docs/fund-a-payment) explains the plans a run can pay with.
- [Fees](/docs/fees) explains Circle's fee on each run.
- [Limits](/docs/limits) lists the fixed limits of this build.
- [API](/docs/api) has the schedule routes behind these screens.
