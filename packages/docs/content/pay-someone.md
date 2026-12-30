Paying someone sends USDC from your vault on Stellar to an address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, through Circle's CCTP V2. You say how much the recipient should get, Veltrin quotes every way your vault could cover it, and you sign one transaction. Then the payment screen follows it until the USDC lands at the recipient's address.

The recipient needs no account and no app. They get plain USDC at their own address on the chain you pick.

## Before you pay

- Your vault needs cash, pledged XLM, or both. See [Add funds](/docs/add-funds).
- Get the recipient's address on the chain they want to be paid on. A wallet address or an exchange deposit address both work, as long as it's an EVM address that can receive USDC on that chain.
- Keep your wallet on Testnet, with some XLM in your account for the Stellar network fee.

Veltrin only offers a chain once a real payout to it is on record. Base Sepolia ([record](/records/gate-zero/G0.3.json)), Arbitrum Sepolia ([record](/records/chains/arbitrum-sepolia-payout.json)), Ethereum Sepolia ([record](/records/chains/ethereum-sepolia-payout.json)) and Polygon PoS Amoy ([record](/records/chains/polygon-amoy-payout-c8738cdd856c.json)) all have one. [Chains and testnet](/docs/chains-and-testnet) has more on each.

## Send a payment

1. On **Home**, tap **Pay someone**, or open **Pay** in the menu. The screen at [/app/pay/new](/app/pay/new) is headed "Pay anyone in USDC on Base, Ethereum, Arbitrum or Polygon PoS Amoy."
2. Under **Arrives on**, pick the chain. It starts on Base Sepolia.
3. Paste the address into **Recipient**. Once it reads as a valid address, a chip shows its short form, the full address and **Valid address**. See [Check the address](#check-the-address).
4. Type the amount in **Recipient gets**. This is the amount that lands on the other chain, with Circle's fee added on top. The label shows "You can pay up to" and what your vault can cover today.
5. Open **Funding options** if you want to change how the vault may cover it. By default, credit is allowed, the quote prefers the lowest cost, nothing is kept back in cash, and the health floor is 1.25. [Fund a payment](/docs/fund-a-payment#choose-your-funding-options) explains each option.
6. Tap **Review payment**. The button shows "Getting a quote" for a moment.
7. On the review screen, look over the plans under **Pay with** and the summary beside them. The recommended plan is already selected. Tap another plan to use it instead. See [Read the quote](#read-the-quote).
8. Tap **Sign and pay**, followed by the amount, such as **Sign and pay 2.00 USDC**. The button shows "Checking it against the vault" while the API builds the transaction for your plan, then "Waiting for your wallet".
9. Approve it in your wallet. The button shows "Sending to Stellar", and then the payment screen opens. See [Follow the payment](#follow-the-payment).

**Change payment**, at the top of the review screen, takes you back to the form with everything you typed still in it.

If the amount is more than your vault can pay today, the form warns "That's more than the vault can pay today. The quote will say what stops it." You can still ask for the quote, and it shows the reason for each plan.

## Check the address

The form checks the address as you type.

| What the screen says | What it means |
| --- | --- |
| "Enter the recipient's address." | The field is empty. |
| "That isn't an EVM address. It starts with 0x and has 40 more characters." | The text isn't a 0x address of the right length. |
| "The capital letters don't match this address's checksum. Copy it again in full." | The address mixes capital and small letters, and they don't match its checksum, so a character may have been changed or cut. |

An address in all small letters passes, and Veltrin writes it with its checksum capitals from then on. The check is about format only. It can't tell whether the address belongs to the person you mean, or whether they can use USDC on that chain.

Once the burn lands on Stellar, the payment can't come back to your vault. Check the address against the one your recipient gave you before you sign.

The amount has checks of its own. "Enter how much the recipient gets." means the field is empty. "Use a number with at most 6 decimals, like 60 or 12.50." means it has more decimals than USDC on the other chain carries. "The amount has to be above zero." and "One payment can be at most 1,000,000 USDC." mark the two ends.

## Read the quote

The review screen is headed with the amount in USDC, the recipient's address in short form and the chain's name. Under it is the selected plan's name and a price check that reads "Prices agree within" a percentage, or "Prices need a look".

The left side shows the **Recipient** with buttons to copy the address and open it on the chain's explorer. Below that, **Credit used by this payment** draws your debt now, what this payment borrows and the credit left, with your health before and after. Then **Pay with** lists every plan, each with its debt and health after. [Fund a payment](/docs/fund-a-payment) explains the plans and why one can't be used.

The summary on the right reads like this.

| Row | What it shows |
| --- | --- |
| **Recipient gets** | The amount that lands on the other chain. |
| **From cash** | Cash the selected plan spends. |
| **From credit** | USDC the selected plan borrows. |
| **Circle fee, at most** | The most Circle can keep for the transfer. |
| **Leaves the vault** | What the vault burns, which is what the recipient gets plus Circle's fee at most. |
| **Arrives on** the chain | The fastest and slowest earlier payouts to this chain, in seconds from the payment being recorded to the mint. It reads "Not timed yet" before the first. |
| **Interest** | What the new borrowing would cost a day at the pool's rate now. |
| **Debt after** | Your debt once the payment goes out. |

Under the summary, a line lists how far RedStone's price for each asset sits from the pool's price, in percent. The note under the button reads "Quote held for" a countdown, then "Nothing moves until you sign." A quote lasts two minutes. [Fund a payment](/docs/fund-a-payment#the-two-minute-quote) covers what happens when it runs out.

## The fee you see before signing

Every payout the app builds pays Circle's forwarding fee, so Circle's forwarding service can submit the mint on the destination chain for you. Each time you ask for a quote, Veltrin asks Circle for this route's forwarding fee at standard finality and takes the highest figure Circle gives. That's **Circle fee, at most**. The vault burns the amount plus that fee, and Circle takes its fee out of the burn, so the recipient gets at least the amount you typed. If Circle charges less, the recipient gets the difference too.

In the recorded runs, Circle kept the full maximum and the recipient got exactly the amount.

| Chain | Recipient got | Circle fee, at most | Circle kept | Record |
| --- | --- | --- | --- | --- |
| Base Sepolia | 1.000000 | 0.0527330 | 0.052733 | [record](/records/activity/outside-app-c8738cdd856c.json) |
| Arbitrum Sepolia | 3.000000 | 0.0788610 | 0.078861 | [record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json) |
| Ethereum Sepolia | 3.000000 | 0.0967410 | 0.096741 | [record](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json) |
| Polygon PoS Amoy | 3.000000 | 0.0515390 | 0.051539 | [record](/records/chains/polygon-amoy-payout-c8738cdd856c.json) |

Two more costs can come with a payment. A plan that borrows shows its interest a day, and a plan that sells shows what the sale costs against the oracle price. Your account also pays the Stellar network fee for the transaction in XLM. In the recorded runs above, it ran from 16,511 stroops for a payout from cash ([record](/records/activity/outside-app-c8738cdd856c.json)) to 45,336 stroops for one that sold and borrowed ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)). [Fees](/docs/fees) lists every fee in one place.

After delivery, the receipt's **Circle fee** row shows what Circle kept, worked out as what left the vault less what arrived.

## Who delivers the mint

Circle's CCTP moves USDC by burning it on Stellar and minting it on the other chain once Circle has signed the burn. Someone has to submit that mint on the destination chain.

- Every burn the app builds for your vault asks Circle's forwarding service to submit the mint, and lets any caller do it. That's what the forwarding fee pays for.
- Veltrin's worker follows every payment. It gives Circle's forwarder two minutes from the moment the payment is recorded.
- If no mint has landed after two minutes, the worker submits Circle's signed message on the destination chain itself. It pays the gas in USDC through Circle's paymaster, so it holds no ETH. In a recorded run on Arbitrum Sepolia, a payout asked Circle's forwarder but allowed it no fee, so it had no reason to deliver. The worker waited out the two minutes, then minted it itself, 121 seconds after the payout was recorded ([record](/records/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json)). The worker's mint also has a run on [Base Sepolia](/records/settlement/out-own-relay-crash.json), sent with forwarding off, so the worker minted it with no wait. [/limits](/limits) has the status on each chain.
- CCTP accepts each message once. If the forwarder and the worker both try, the second one fails harmlessly, and the worker records whoever delivered first. A payment is never minted twice.
- Whoever delivers it, the worker reads the mint from the destination chain and checks that it went to your recipient for the amount Circle signed, less its fee, before it marks the payment delivered.

The receipt's timeline tells you which one it was. A step reading "Delivering on the destination chain" means the worker submitted the mint itself. A timeline that goes straight from "Signed by Circle" to "Delivered" means someone else delivered it first. In the 2 USDC payment to Arbitrum on 28 Dec 2026, Circle signed the burn 9.3 seconds after it was recorded and the mint was confirmed at 13.2 seconds, well inside the worker's two minutes ([record](/records/payments/three-plans-c8738cdd856c.json)). In a run where the worker delivered a payout itself and was killed mid-delivery, the next attempt sent the same message, and the payout landed once and settled 56.8 seconds after it was recorded ([record](/records/settlement/out-own-relay-crash.json)).

A payout you sign straight to the vault, outside the app, is followed the same way, with two limits on the worker's own deliveries. It only delivers one of 1 USDC or more, and at most 5 a vault in any 24 hours. A payment made in the app has no such limit.

## Follow the payment

The payment screen opens at `/app/pay/` followed by the payment's ID. Its headline says where the money is.

- "Nothing left the vault." when the payment never went out.
- The amount, "on its way to" the recipient and chain, while it moves. Until delivery, the amount is what left the vault, Circle's fee included.
- The amount, "delivered to" the recipient and chain, once it lands. From then on, the amount is what arrived.
- The amount and recipient, then "needs a look.", when it stopped.

While it moves, the line under the headline reads "This page updates on its own. You can close it, the transfer carries on." Three stages track it. **Sent on Stellar** reads "Your vault burned the USDC", **Signed by Circle** reads "Circle attested the burn", and **Delivered on** the chain reads "USDC minted to the recipient", each with the time it happened. A stage still to come reads "Next", and the current one reads "Happening now". Under them, "Checking every few seconds" shows while it's still moving, and "Times in" names your time zone.

The receipt sits below. It shows the recipient, **Left the vault**, **Circle fee**, **Recipient got** and **Speed**, which is always **Standard transfer** for a payout. **Check it yourself** links the burn on Stellar testnet and the mint on the other chain, and **Timeline** lists each step as the worker recorded it. **Copy receipt link** copies a public link that anyone can open. It shows amounts, addresses and hashes, never your name. See [Receipts and activity](/docs/receipts-and-activity).

### What each state means

The badge at the top of the receipt and the timeline use these names.

| Badge | Timeline | What it means |
| --- | --- | --- |
| **Sending** | "Sent to the source chain" | Veltrin recorded your signed transaction and sent it to Stellar. Nothing is confirmed yet. |
| **Checking it landed** | "Checking the source chain" | The worker hasn't seen the burn on Stellar yet and keeps looking. It only gives up once the transaction's time limit, the end of the quote, has passed and the ledger doesn't have it. |
| **Waiting for Circle** | "Burn confirmed, waiting for Circle" | The burn is on the ledger, so the USDC has left your vault. Circle hasn't signed it yet. |
| **Signed by Circle** | "Signed by Circle" | Circle signed the burn, so the mint can be submitted. |
| **Delivering** | "Delivering on the destination chain" | The worker submitted the mint itself, after two minutes without one. |
| **Delivered** | "Delivered", then "Settled" | The mint landed and the worker checked the recipient and the amount. A payout settles right after, because there's nothing to split. |
| **Not sent** | "Refused by the source chain" | The burn never landed. No USDC left the vault and no debt was taken on. |
| **Needs a look** | "Stopped for a look" | The worker stopped. The reason is on the screen. |

Once the burn is confirmed, Veltrin never reports the payment as cancelled. From **Waiting for Circle** on, the money is either on its way, delivered, or stopped with a reason.

### When a payment stops

When nothing left the vault, the screen says "Nothing left the vault." and "The network refused the transaction, so no USDC was burned and no debt was taken on. You can pay again with a new quote." Tap **Pay again** to start over. This happens when Stellar refuses the transaction, when it fails on the ledger, or when its time limit passes before it lands. A recorded burn that was signed and never sent was reported as not sent 63 seconds in, with the vault unchanged ([record](/records/settlement/out-never-sent.json)). A burn that failed on the ledger took the borrow with it, so the vault's debt didn't change ([record](/records/gate-zero/G0.6.json)).

When the worker stops after the burn, the screen says "This transfer stopped and needs a look." with the reason, then "The burn below is final, so the USDC is not lost. Delivery can be finished from Circle's attestation by anyone, and nothing is ever sent twice."

| Reason on the screen | What it means |
| --- | --- |
| "the burn confirmed but Circle has no message for it after 6 hours" | Circle hasn't signed the burn within six hours of it landing. |
| "the burn does not match this payment:" followed by "source chain", "destination chain", "recipient", "vault" or "amount" | The burn Circle signed differs from the payment Veltrin recorded in the field it names. |
| "delivered to" followed by an address | The mint went to an address other than your recipient. |
| "delivered" followed by one amount, "instead of" another | The mint paid a different amount from the one Circle signed, both in USDC's smallest units. |
| "this payout was made outside the app and is under the 1 USDC the worker relays itself. Anyone can finish it with Circle's attestation" | A payout you signed outside the app was too small for the worker to pay gas on. |
| "the worker already relayed 5 payouts made outside the app for this vault in the last 24 hours. Anyone can finish this one with Circle's attestation" | The worker hit its daily limit for payouts made outside the app. |

When a step fails and the worker is going to try it again, the screen shows "Retrying a step." with the error. You don't need to do anything. [What happens when something fails](/docs/when-something-fails) goes through each case.

## When a payment is refused before it leaves

None of these move any money. When a message comes from Veltrin's API, the app shows the API's own sentence with its first letter capitalized.

### On the review screen

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "The vault can't pay this right now." with the reasons | No plan can cover this payment. | Read the reasons. [Fund a payment](/docs/fund-a-payment#why-a-plan-cant-be-used) explains each one. |
| "This quote expired." | Two minutes passed. "Prices and the vault may have moved since. A new quote takes a second." | Tap **Get a new quote**. |
| "This quote can't be signed again." | The transaction for this quote was built in an earlier attempt that didn't finish, such as before a reload. | Tap **Get a new quote**. |
| "This quote isn't here any more" | No quote has this ID. | Tap **Try again** to go back to the form. |
| "The demo vault is watch-only. Connect your own wallet to pay." | You're watching the demo vault. You can quote, but not sign. | Connect your own wallet. |
| "Payouts to" a chain "aren't offered: none has been proven yet" | The chain has no payout on record. | Pick a chain the form offers. |
| "Too many requests. Try again in" a number of seconds | The API allows a burst of 6 requests that write, then 12 a minute from each client. | Wait the seconds it names. |

### While signing and sending

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "The quote has expired. Ask for a new one" | The quote ran out while you were signing. | Wait for **Get a new quote**, or tap **Change payment** and **Review payment**. |
| "That plan cannot be used:" followed by its reasons | The plan you picked isn't feasible. | Pick a plan without **Can't be used**. |
| "The network would refuse this payment now. Ask for a new quote" | The API simulated the transaction against the ledger and it would fail, so it gave you nothing to sign. | Tap **Change payment**, then **Review payment** for a fresh quote. |
| "The quote changed or expired" | The quote ran out or was fixed to a plan while the transaction was being built. | Get a new quote. |
| "This quote is already fixed to the" plan "plan" | A transaction for another plan was already built for this quote. Each quote is fixed to the first plan it's built for. | Get a new quote to use a different plan. |
| "You closed the wallet without signing. Nothing was sent." | You closed or declined the wallet's prompt. | Tap **Sign and pay** again while the quote lasts. |
| "Your wallet is set to another network. Switch it to Testnet and sign again." | The wallet isn't on Testnet. | Switch it and tap **Sign and pay** again. |
| "The transaction differs from the one that was reviewed" | What your wallet signed isn't the transaction the API built. | Sign again without changing the transaction. |
| "The vault's owner did not sign it" | Another account signed. A stranger's signature on a real quote was refused this way ([record](/records/payments/payment-from-credit.json)). | Sign with the vault's owner account. |
| "Prices changed since the quote, so this credit can't go ahead:" followed by the reasons | The plan borrows, and the price checks failed when the API checked again right before sending. | Pick a plan that doesn't borrow, or wait and get a new quote. See [Fund a payment](/docs/fund-a-payment#price-checks-before-credit). |
| "This quote has already been paid or has expired" | A quote pays once. The same signed payment sent a second time was refused this way ([record](/records/payments/payment-from-credit.json)). | Open [Activity](/app/activity) to find the first payment. |
| "The run due on" a date "is already being paid by another quote" | This quote pays a scheduled run, and another quote is already paying it. | See [Scheduled payments](/docs/scheduled-payments). |
| "That transaction is already recorded for a different payment" | The burn's hash is already recorded for another payment. | Get a new quote. |

The wallet's other refusals are in [Open a vault](/docs/open-a-vault#in-your-wallet). After a refusal while signing, **Sign and pay** signs the same transaction again, so you can retry while the countdown runs.
