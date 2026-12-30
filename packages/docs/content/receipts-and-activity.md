**Activity** lists every payment your vault sent or got, and what Stellar shows that the app didn't make: payouts you signed some other way, and calls the vault refused. Each payment opens a receipt with its amounts, how it split, and its transactions on both chains, so you can check every number on each chain's own explorer instead of taking Veltrin's word for it.

Activity is at [/app/activity](/app/activity), under the heading "Every payment and every refused call, with its hashes."

## Read your activity

The line above the list counts what's there, "X payments, Y refused calls, newest first, times in" and your time zone. The app shows times in your browser's time zone and names it there. The list holds the vault's 50 newest entries.

### Filters

| Filter | What it shows | When it's empty |
| --- | --- | --- |
| **All** | Everything. | "No payments yet" and "Every payment you send and every payment you get shows up here." with **Pay someone** |
| **Paid** | Payouts from your vault, at `/app/activity?show=out`. | "Nothing paid out yet" |
| **Got paid** | Income into your invoices, at `/app/activity?show=in`. | "No income yet" |
| **Refused** | Calls the vault turned down, at `/app/activity?show=refused`. | "No refused calls" |

### What each row says

A payout reads "Paid" and the recipient's address, with the chain it went to. A payment in reads "Got paid for" and the invoice's title, or "Got paid" when it isn't tied to an invoice the API knows. The small line under each gives the time, or the date if it's more than 20 hours ago, then a note.

| Note | When you see it |
| --- | --- |
| "From your vault on Stellar" | A payout you made in the app. |
| "Nothing left the vault" | A payout that never left Stellar. |
| "made outside the app" | A payout or refused call the app didn't make. See [Payments made outside the app](#payments-made-outside-the-app). |
| "X repaid by your rule" | A payment in that's been split. "across N payments" follows when one split covered several. |
| The invoice's title, "From Base Sepolia" or "Income" | A payment in that hasn't been split yet. |

On the right is the amount, with a minus for money out and a plus for money in, and the payment's status.

| Status | What it means |
| --- | --- |
| **Sending** | The burn is being sent to its first chain. |
| **Checking it landed** | The burn was signed and the worker is looking for it. |
| **Not sent** | The first chain refused it. Nothing left. |
| **Waiting for Circle** | The burn confirmed and Circle hasn't signed it yet. |
| **Signed by Circle** | Circle signed it and it can be delivered. |
| **Delivering** | Someone is delivering it on the other chain. |
| **Delivered** | It arrived. For a payout this is the end. For income it means it arrived at the invoice's address and is waiting to split. |
| **Splitting** | The vault is applying your rule to it. |
| **Split** | Income that arrived and was split by your rule. |
| **Needs a look** | It stopped partway. See [When a transfer stops](#when-a-transfer-stops). |

Tap a payment to open its receipt. The same states are explained from the money's side in [What happens when something fails](/docs/when-something-fails).

## Payments made outside the app

Your vault is a contract on Stellar, so you can call it without Veltrin, and anyone can send it a call. The worker reads each vault's events from Stellar every 10 seconds and stores them, so the activity shows what the chain did, not only what the app did. It follows every vault the app has a payment, an opened invoice or a confirmed schedule for. The first time it reads a vault it starts from the oldest ledger the Stellar RPC still holds, about 7 days back. Anything older is only in the [evidence](/docs/evidence).

- A payout you signed some other way, to a chain Veltrin offers, is registered as a payment and followed to its mint like one from the app. Its row reads "made outside the app", reaches **Delivered** and opens a receipt.
- A payout to a chain Veltrin doesn't offer stays an event. Its row reads "made outside the app" with a **Sent** status, and tapping it opens the burn on Stellar Expert, because the burn is all Veltrin can show.

Delivering a payout costs the worker gas, so it delivers a payout made outside the app itself only from 1 USDC, and at most 5 times a vault in any 24 hours. Circle's forwarder usually delivers first. If it hasn't within two minutes and the payout is smaller or over that count, the worker doesn't send it, and the receipt shows one of these reasons while it waits. Anyone holding Circle's attestation can still finish it. The worker keeps looking, less often as it ages, and the receipt reads Delivered once somebody does. Payouts made in the app have no such limit. See [Limits](/docs/limits).

- "this payout was made outside the app and is under the 1 USDC the worker relays itself. Anyone can finish it with Circle's attestation"
- "the worker already relayed 5 payouts made outside the app for this vault in the last 24 hours. Anyone can finish this one with Circle's attestation"

In a recorded run, the owner signed a 1 USDC payout to Base straight to the demo vault of that time in [`d89e465f`](https://stellar.expert/explorer/testnet/tx/d89e465fa8028ec97cdbd6f53cd915abd9181ceeac7774a2d1af1516165c9d46). The deployed API listed it, marked as made outside the app, 11.4 seconds after the run's refused call landed. The worker followed it to its mint in [`0x4431da93`](https://sepolia.basescan.org/tx/0x4431da93118a2235614b37d2e78ba74ac7395a3a5c68f60e9c37cb523b8531d6): 1.000000 arrived, with a Circle fee of 0.052733, 17.3 seconds after that refusal ([run](/records/activity/outside-app-c8738cdd856c.json)). Its receipt is at [/receipt/21bacc5e-2571-41c5-9d3f-35e105313d9a](/receipt/21bacc5e-2571-41c5-9d3f-35e105313d9a).

## Refused calls

A refused call is a transaction that reached the ledger and failed, such as a stranger trying to take cash out. A failed call publishes no event, so the worker reads failed transactions from Horizon instead. It reads them for each vault's owner and for the accounts Veltrin is set to follow, and the first time it learns of a vault it reads those accounts' whole history once. A vault owned by a smart account, such as one made with a passkey, has no history of its own on Horizon, because its calls are sent by Veltrin's fee relay. The relay simulates each call first and doesn't send one that fails there, so those vaults list their events and no refused calls. The app checks every transaction against the vault before your wallet sees it, so a call made in the app never fails this way.

A refused call from an account the worker doesn't follow doesn't appear in your activity. It's still on the ledger, so look up the vault on Stellar Expert to see every call.

A refused call's row reads "Refused:" and the call's name, then "made outside the app" and who signed it, either "signed by the owner" or "signed by" an address and "not the owner". Its status is **Refused**. Tapping it opens the transaction on Stellar Expert, where the result shows why it failed.

| Row says | The vault call |
| --- | --- |
| "Refused: Add collateral" | `deposit` |
| "Refused: Withdraw collateral" | `withdraw` |
| "Refused: Borrow" | `borrow` |
| "Refused: Repay" | `repay` |
| "Refused: Pay out" | `pay_out` |
| "Refused: Pay out on credit" | `borrow_and_pay_out` |
| "Refused: Sell collateral" | `sell` |
| "Refused: Sell and pay out" | `sell_and_pay_out` |
| "Refused: Withdraw cash" | `withdraw_cash` |
| "Refused: Release the reserve" | `release_reserve` |
| "Refused: Change the rule" | `set_rule` |
| "Refused: Pause the vault" | `set_paused` |
| "Refused: Open an invoice" | `open_collection` |
| "Refused: Split income" | `allocate` |
| "Refused: Recover from an invoice" | `recover` |

In the same recorded run, a stranger's `withdraw_cash` failed in [`2f7993f5`](https://stellar.expert/explorer/testnet/tx/2f7993f523e4f398e4aca6e18a273b6f5c2a49594641dfb43a86ac83af519a07) and the activity listed it as made outside the app and not signed by the owner ([run](/records/activity/outside-app-c8738cdd856c.json)). Every error the vault can return is listed in [Contracts](/docs/contracts).

## Open a receipt

A payment's row opens its receipt at `/app/activity/<id>`. A payment you made a moment ago opens at `/app/pay/<id>`, which shows the same receipt with its progress on top. The page checks for changes every few seconds until the payment settles, and says "This page updates on its own. You can close it, the transfer carries on." Once settled, the line under the heading says where the money is, such as "Delivered".

The heading says what happened in one sentence.

| Heading | When |
| --- | --- |
| "X USDC delivered to" the recipient "on Base." | A payout that arrived. |
| "X USDC on its way to" the recipient "on Base." | A payout still moving. |
| "Nothing left the vault." | A payout the network refused. |
| "Got paid X USDC from Base." | Income that arrived. |
| "X USDC on its way from Base." | Income still moving. |
| "That payment never left Base." | Income whose burn never confirmed. |
| "X USDC to" the recipient "on Base needs a look." or "A payment of X USDC from Base needs a look." | A transfer that stopped partway. |

### Each line of a receipt

| Line | What it shows |
| --- | --- |
| Title | For a payout, the schedule's memo, the invoice's title, or "Payment to Base Sepolia". For income, "Income for" the invoice's title, or "Income from Base Sepolia". |
| "Made outside the app" | Shown under the title when you signed the payout without the app and the worker found it. |
| Route | Which chain it left and which it arrived on. |
| "Scheduled run due" and a date | Shown when a [schedule](/docs/scheduled-payments) made the payout. |
| **Recipient** or **Paid into** | The address on the other chain for a payout, or the invoice's Stellar address for income, with a copy button. |
| **Left the vault** or **Sent by the payer** | What was burned, with six decimals. "Not known yet" until the worker reads it. |
| **Circle fee** | What was burned less what arrived. "Known once delivered" before then. |
| **Recipient got** or **Delivered** | What arrived. Until then, where the money is, such as "On its way". |
| **Speed** | "Fast transfer" or "Standard transfer", the finality Circle waited for. See [Fees](/docs/fees). |
| **How this payment split** | For income, **Repaid debt**, **To your reserve**, **To your wallet** and **Received**, with every digit the contract moved, so the three add up to what was received. When one split covered several payments into the same invoice, these are their totals together. See [Your income rule](/docs/your-income-rule). |
| **Check it yourself** | **Burn on** the first chain, **Mint on** the second, and for income **Split on Stellar testnet**. Each hash links to that chain's explorer. A mint shows "Not yet" until it's delivered, and a split until it's settled. |
| **Timeline** | Each step with its time to the second, "Each step as the worker recorded it." |
| The share line | "Anyone with this link can check this receipt. It shows amounts, addresses, hashes and the invoice or schedule's title." with a button that copies the receipt's public link. |

### The progress steps

Beside the receipt, or above it on `/app/pay/<id>`, the steps read "Sent on Stellar", "Signed by Circle" and "Delivered on Base" for a payout. For income they read "Sent on Base", "Signed by Circle", "Delivered on Stellar" and "Split". Each one done shows when, such as "Your vault burned the USDC" and the time. The current step says "Happening now", later ones say "Next", and a step that won't happen says "Didn't happen".

### The timeline

The timeline lists each state the worker recorded, oldest first.

| Timeline says | What happened |
| --- | --- |
| "Sent to the source chain" | The burn was sent. |
| "Checking the source chain" | The burn was signed but not seen yet. |
| "Refused by the source chain" | The burn's time ran out and the chain doesn't have it. |
| "Burn confirmed, waiting for Circle" | The burn is final on the first chain. |
| "Signed by Circle" | Circle attested the burn. |
| "Delivering on the destination chain" | A mint was sent on the second chain. |
| "Delivered" | The mint landed. |
| "Splitting" | The vault's `allocate` was sent. |
| "Settled" | The transfer is done, and for income, split. |
| "Stopped for a look" | The transfer stopped. See below. |

For a payout made outside the app, the first step is dated by the burn's own ledger, which can be well before the worker found it. When the worker found it more than a minute after the burn, the timeline adds a line at that point, "The worker found this payout on Stellar and started following it", with the time.

### When a transfer stops

A receipt can carry one of three notices above it.

| Notice | What it means | What to do |
| --- | --- | --- |
| "Nothing left the vault." with "The network refused the transaction, so no USDC was burned and no debt was taken on. You can pay again with a new quote." | The payout never reached the ledger. | Tap **Pay again**. |
| "This transfer stopped and needs a look." with the reason, and "The burn below is final, so the USDC is not lost. Delivery can be finished from Circle's attestation by anyone, and nothing is ever sent twice." | The worker stopped. The reason says why, such as Circle having no message for the burn after 6 hours, or the rule being paused for a day. | Follow the reason. See [What happens when something fails](/docs/when-something-fails). |
| "Retrying a step." with the reason | A step failed once and the worker is trying again. | Wait. The page updates on its own. |

## Share a receipt

Every receipt has a public page at `/receipt/<id>` that anyone with the link can open, with no wallet. Copy it with the button on the share line. The public page says "Every amount below comes from the chains. Open each hash to check it on the chain's own explorer. Times are in UTC." A payer who paid through checkout gets the same page from **Follow the receipt**.

Anyone who knows your vault's address can also list its receipts through the API, with its invoices and schedules. The address is on chain, in every transaction the vault makes, so treat them all as public. See [Who can see what](#who-can-see-what).

Receipt IDs are long and random. A wrong one shows "No receipt with this ID" and "Check the link was copied whole. Receipt IDs are long on purpose, so nobody can guess one." Inside the app the same mistake shows "No transfer with this ID".

The API serves the same receipt as JSON at `GET /receipts/<id>`. See [API](/docs/api).

### Who can see what

| What | Who can read it |
| --- | --- |
| Payments, balances, debt and your income rule | Everyone. They're on public testnet ledgers. |
| A vault's receipts, its invoices with their titles and checkout links, and its schedules with their notes and recipients | Anyone who knows the vault's address, through the API. The demo and the app read them the same way, with no sign-in. |
| One receipt or invoice | Anyone with its link. |
| A quote | Only someone given its random ID. No route lists quotes. |

Don't put anything private in an invoice's title or a schedule's note.

## Check each hash yourself

A receipt's numbers come from the chains, and you can read every one of them there.

1. Open **Burn on** the first chain. For a payout it's on Stellar Expert, and shows your vault's call and the USDC it burned through Circle's token messenger. For income it's on the payer's chain explorer, [sepolia.basescan.org](https://sepolia.basescan.org), [sepolia.arbiscan.io](https://sepolia.arbiscan.io), [sepolia.etherscan.io](https://sepolia.etherscan.io) or [amoy.polygonscan.com](https://amoy.polygonscan.com), and shows the USDC sent to Circle.
2. Ask Circle for the attestation. Open `https://iris-api-sandbox.circle.com/v2/messages/<domain>?transactionHash=<burn hash>`, where the domain is the chain the burn was on: 27 for Stellar, 6 for Base Sepolia, 3 for Arbitrum Sepolia, 0 for Ethereum Sepolia and 7 for Polygon PoS Amoy. The answer has Circle's message for the burn, its status and the attestation, and once the USDC is delivered, the hash of the transaction that delivered it.
3. Open **Mint on** the second chain. A payout's mint is on [sepolia.basescan.org](https://sepolia.basescan.org), [sepolia.arbiscan.io](https://sepolia.arbiscan.io), [sepolia.etherscan.io](https://sepolia.etherscan.io) or [amoy.polygonscan.com](https://amoy.polygonscan.com) and shows USDC arriving at the recipient. Income's mint is on Stellar Expert and shows USDC arriving at the invoice's address.
4. For income, open **Split on Stellar testnet**. The vault's `Allocated` event lists `received`, `repaid`, `reserved`, `released` and `kept`, in Stellar units with seven decimals. `kept` is any part of `released` that stayed in the vault because your account couldn't receive it.
5. Compare. USDC on the EVM chains has six decimals and on Stellar seven, so 1.000000 on Base is 10000000 units on Stellar. **Circle fee** is what was burned less what was minted.

The demo vault's 2 USDC invoice from Base makes a good first check. Its burn is [`0x9ce2a7c5`](https://sepolia.basescan.org/tx/0x9ce2a7c5041abe59a3a8280a6d255b260f73a306beccb74eb00ba0be370f99d4), its mint [`ba4c6604`](https://stellar.expert/explorer/testnet/tx/ba4c66043f71097a727ed25d1a6e36625c341e9a7dc9aef6d7af3e245f6c9890) and its split [`14108f46`](https://stellar.expert/explorer/testnet/tx/14108f46aa4dc59a59671263ffd73c8c6f0e89c3b42a8e99d159c5c30bcb2466), which received 20002620 units and split them 10001310, 4000524 and 6000786 ([run](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)). For a payout, a 0.5 USDC payment to Base paid from credit burned in [`139f0871`](https://stellar.expert/explorer/testnet/tx/139f08713313082963a65786c0b7e32dbd219f3366b5ff05e5ed577257bcbb95) and minted 0.500000 to the recipient in [`0xadfe8b9b`](https://sepolia.basescan.org/tx/0xadfe8b9b87e1ef342bbfc82cb622ff11ebd5a6c1e50ba771cb028fe32f634cb5) ([run](/records/payments/payment-from-credit.json)). That run used a local copy of the API, so its receipt isn't on this site. The demo vault's 1 USDC payment to Base from credit is, at [/receipt/8107f6fe-c8f1-4bcc-a7dd-e2673b9ba1aa](/receipt/8107f6fe-c8f1-4bcc-a7dd-e2673b9ba1aa).

Every recorded run, with the hashes behind each claim in these docs, is on [Evidence](/docs/evidence).

## Related pages

- [Get paid with an invoice](/docs/get-paid-with-an-invoice) is where income rows come from.
- [Pay someone](/docs/pay-someone) is where payout rows come from.
- [What happens when something fails](/docs/when-something-fails) covers every way a transfer can stop.
- [Security](/docs/security) explains what the worker can and can't do with what it reads.
