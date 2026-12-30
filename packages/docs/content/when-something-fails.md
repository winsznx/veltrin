A payment crosses two chains and passes through Circle, so there are several places it can wait or stop. Veltrin's rule is that once a burn is confirmed on chain, the USDC is in transit and is never reported as cancelled. Before that point, a payment that didn't land is reported as not sent, and nothing left the vault.

This page lists every state a payment can be in, each way it can stall or be refused, the exact message you'll see, what Veltrin does about it, and what you can do.

## Where a payment can be

The worker moves each transfer through these states, one step at a time, and every receipt shows the current one.

| State | What it means | The receipt says | What happens next |
| --- | --- | --- | --- |
| `SOURCE_SUBMITTING` | The signed burn was recorded and is being sent | Not confirmed yet | The worker looks the transaction up on the source chain |
| `SOURCE_UNKNOWN` | It was signed but isn't on the ledger yet | Not confirmed yet | The worker keeps looking until the transaction's time limit passes |
| `SOURCE_REJECTED` | It failed on chain, or expired without landing | Not sent, nothing left the vault | Nothing was burned, sold or borrowed. Pay again with a new quote. |
| `ATTESTATION_PENDING` | The burn is confirmed and Circle hasn't signed it yet | On its way | The worker waits for Circle's attestation |
| `ATTESTED` | Circle signed the message | On its way | For a payout, Circle's forwarder delivers it, or the worker does after two minutes. For income, the worker mints it on Stellar |
| `DESTINATION_SUBMITTING` | The worker sent the mint itself | On its way | If that mint fails or expires, the same message is sent again |
| `DELIVERY_CONFIRMED` | The mint is on the destination chain, to the right recipient, for the right amount | Delivered | A payout is done. Income goes on to be divided by your rule. |
| `ALLOCATING` | `allocate` was sent for an incoming payment | Delivered | The worker confirms what it repaid, reserved and released |
| `RECONCILED` | Finished and checked on both chains | Delivered | Nothing |
| `ACTION_REQUIRED` | The worker stopped and a person needs to look | Needs a look | See below |

A transfer in `SOURCE_REJECTED`, `RECONCILED` or `ACTION_REQUIRED` is settled, and the worker leaves it alone.

When a step fails for a reason that may pass, such as a busy RPC, the worker tries again later, waiting longer each time up to about five minutes. The receipt shows **Retrying a step.** with the reason.

## When a transfer needs a look

`ACTION_REQUIRED` means the worker found something it shouldn't decide on its own. The receipt shows **This transfer stopped and needs a look.** with the reason. If the burn was confirmed, the USDC isn't lost, and anyone holding Circle's attestation can still finish delivery. Nothing is ever sent twice.

| Reason on the receipt | Why |
| --- | --- |
| "the burn confirmed but Circle has no message for it after 6 hours" | Circle hasn't attested a confirmed burn in 6 hours |
| "the burn does not match this payment: " then the field | What Circle attested differs from what was recorded, in its source chain, destination chain, recipient, vault, amount or forwarder |
| "delivered to " then an address | The mint went to someone other than the recipient |
| "delivered " then two amounts | The mint was for a different amount than the burn less Circle's fee |
| "the payment arrived and counts, but it has left the invoice's address and the vault's events no longer show how" | A day after the USDC left the invoice's address, the worker still can't find the call that split it |
| A transaction hash, then "allocated nothing" | `allocate` landed but moved nothing |

For a payout that stopped before its mint, see [Circle doesn't deliver the mint](#circle-doesnt-deliver-the-mint). For income that can't be divided, see [Income that can't be divided](#income-that-cant-be-divided).

A payout made outside the app can also wait without stopping, because the worker won't pay to deliver it. The worker keeps looking and records it once somebody delivers it. Both limits are in [Limits](/docs/limits#payouts-made-outside-the-app).

| Reason on the receipt | Why |
| --- | --- |
| "this payout was made outside the app and is under the 1 USDC the worker relays itself. Anyone can finish it with Circle's attestation" | A payout signed outside the app, too small for the worker to pay gas on |
| "the worker already relayed 5 payouts made outside the app for this vault in the last 24 hours. Anyone can finish this one with Circle's attestation" | A payout signed outside the app, past the worker's daily relays for that vault |

## A burn that never lands

A payout's transaction carries a time limit, the end of the quote's two minutes. If it doesn't reach the ledger by then, the network can never accept it.

- If the network refuses it outright when the API sends it, the API answers with `"sent": "refused"` and the reason, and a scheduled run it was paying is released so it can be quoted again.
- If the send's outcome is unclear, the API answers `"sent": "unconfirmed"`. The payment may still land, and the worker finds out.
- The worker keeps looking until the time limit passes. If the ledger doesn't have it by then, the transfer moves to `SOURCE_REJECTED` with "the burn expired without landing". If it landed and failed, it's "the burn failed on chain".

Either way nothing was burned, sold or borrowed, and the receipt says **Nothing left the vault.** A burn signed but never sent was recorded as not sent once it expired, with the vault unchanged ([record](/records/settlement/out-never-sent.json)).

A payment someone reports for an invoice is handled before it's tracked. If its burn isn't confirmed yet on the source chain, the API says "Base Sepolia hasn't confirmed that transaction yet. Try again in a few seconds", naming the chain. If it failed, "that transaction failed on Base Sepolia, so nothing was sent".

## Circle is slow to attest

After a burn, Circle's attestation service has to sign the message before anyone can mint. How long that takes depends on the finality the burn asked for.

- Fast finality, which checkout uses, attested 1 USDC from Base in 5.7 seconds ([record](/records/gate-zero/G0.4-fast.json)).
- Standard finality took 17 minutes 42 seconds to attest the same amount from Base ([record](/records/gate-zero/G0.4-standard.json)).

While it waits, the transfer stays in `ATTESTATION_PENDING` and the receipt says **On its way**. If Circle has no message for a confirmed burn after 6 hours, the worker moves it to `ACTION_REQUIRED`.

If Circle rate limits the worker, it waits as long as Circle asks before trying again. A fast attestation lapses after about a day. If a mint hasn't landed by then, the worker asks Circle to sign the same message again, which keeps the same nonce, so it still can't pay twice. These two paths have only been tested without a network.

## Circle doesn't deliver the mint

Every payout made in the app asks Circle's forwarder to submit the mint on the destination chain. If no mint lands within two minutes of the transfer being recorded, the worker submits it itself, paying gas in USDC through Circle's paymaster with the operation sent to Pimlico's public bundler. In a recorded run on Arbitrum Sepolia, a payout asked Circle's forwarder but allowed it no fee, so it had no reason to deliver. The worker waited out the two minutes, then minted it itself, 121 seconds after the payout was recorded ([record](/records/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json)). The worker's mint also has a run on [Base Sepolia](/records/settlement/out-own-relay-crash.json), sent with forwarding off, so the worker minted it with no wait. [/limits](/limits) has the status on each chain.

If the worker can't, or won't because the payout was made outside the app and is past its limits, anyone can finish delivery. Delivering it doesn't need Veltrin.

1. Get the message and attestation from Circle's attestation API, `https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=` followed by the burn's hash. Stellar is CCTP domain 27.
2. Call `receiveMessage(message, attestation)` on `MessageTransmitterV2` at `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275`, the same address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy.

CCTP accepts each message once, so a second delivery fails harmlessly. The worker records whoever delivered first. [Official sources](/docs/official-sources) has Circle's page for each address.

## The worker crashes

The worker saves each Stellar transaction's hash before it sends it. After a crash, the next worker looks that hash up and carries on, so it never sends a second burn, mint or allocation. Each transfer is held under a short lease, so if a worker dies another picks the transfer up once the lease runs out.

- It never burns twice, because a burn is signed once. You sign it, or on a passkey vault's schedule the scheduler key does, for a run it can pay only once a period.
- It can't deliver twice, because CCTP accepts each message once.
- Its own EVM mint isn't saved first. The next worker finds it through Circle's attestation.
- If somebody else delivers a payment or divides it first, the worker finds their transaction and records it.

These runs used the real worker as its own process and real testnet transfers. A crash means the process was killed with `SIGKILL`. [Evidence](/docs/evidence#settlement) lists them all.

| Scenario | What it proves | Record |
| --- | --- | --- |
| A payout with two workers running | One burn and one mint, never two | [out-two-workers.json](/records/settlement/out-two-workers.json) |
| The worker killed after the burn, then replaced | The new worker carried on, with one burn and one mint | [out-crash-after-burn.json](/records/settlement/out-crash-after-burn.json) |
| The worker killed while delivering a payout itself | The next one retried the same message and the payout settled once | [out-own-relay-crash.json](/records/settlement/out-own-relay-crash.json) |
| A burn signed but never sent | Reported as not sent once it expired, with the vault unchanged | [out-never-sent.json](/records/settlement/out-never-sent.json) |
| An incoming payment delivered and divided by another account | The worker found both transactions and sent none | [in-settled-by-others.json](/records/settlement/in-settled-by-others.json) |
| An incoming payment with the worker killed twice | The same two transactions were picked up, nothing sent twice | [in-crash-twice.json](/records/settlement/in-crash-twice.json) |
| An incoming payment at fast finality | Received and divided by the rule | [in-fast.json](/records/settlement/in-fast.json) |
| An incoming payment at standard finality | Received and divided by the rule, with no Circle fee | [in-standard.json](/records/settlement/in-standard.json) |

If the worker is down for a long time, transfers wait for it. Circle's forwarder usually delivers payouts without it. It doesn't deliver to Stellar, so income waits until the worker is back, or until anyone holding Circle's attestation calls `mint_and_forward` on Circle's CctpForwarder contract. Any account can then call `allocate`. The **Status** page shows when the worker last moved a transfer.

## The vault refuses a call

The vault contract checks every call. A refused call fails on chain and changes nothing, though it still pays its network fee. Each error below was sent to testnet as a real transaction against the earlier demo vault, which runs the same code, and its cash, reserve and rule were the same afterwards ([record](/records/refusals/vault-c8738cdd856c.json)).

| Error | When | Failed on testnet |
| --- | --- | --- |
| `InvalidAmount` (1) | An amount is zero or negative | [`ecc2d25b`](https://stellar.expert/explorer/testnet/tx/ecc2d25bf6cd87334b68b49a5913c96b0cc0e9ebc3bfe83d5424cb0cc980833c) |
| `InvalidRule` (2) | Repay and reserve together are over 100%, or the cap is negative | [`7c46eb46`](https://stellar.expert/explorer/testnet/tx/7c46eb46c372e3e813e963ad5655f083505296c99460a51b99b34570f79e778d) |
| `RuleNotSet` (3) | `allocate` with no rule set | Test only |
| `RulePaused` (4) | `allocate` while the rule is paused | Test only |
| `NothingToAllocate` (5) | `allocate` on an invoice address that holds nothing | Test only |
| `InsufficientCash` (6) | Paying, repaying or withdrawing more cash than the vault holds outside its reserve | [`be2d0427`](https://stellar.expert/explorer/testnet/tx/be2d04275877a1bcefcb4a6734286b11577e65caffc1768d4925c012e1a867f7) |
| `InsufficientReserve` (7) | Releasing more than the reserve holds | [`6b3027b7`](https://stellar.expert/explorer/testnet/tx/6b3027b709a3f40b878e3d526c9cffb5e5f717d327ddc04d8266cd3b1448df5c) |
| `NotCctpPrecision` (8) | A payout or fee with more decimals than CCTP's six | [`96367901`](https://stellar.expert/explorer/testnet/tx/96367901e8eed7816f334318fdbf732fe7e9906c241cbc67f714c3d82e656f6a) |
| `InvalidSale` (9) | Selling USDC, a sale with no minimum, or a swap that returned less than its minimum | [`dea8b3fe`](https://stellar.expert/explorer/testnet/tx/dea8b3fe52838740826d0be7b42b4dcd0a1eaf1de2a4eda17ffe9e0e615f957b) |
| Not the owner | Anyone but the owner calling an owner-only function | [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82) |

The Blend pool refuses a borrow that would leave health below its minimum with `InvalidHf`, error 1205 ([record](/records/payments/credit-limit.json)).

The app simulates each call before you sign, so most of these never reach your wallet. Instead the API answers:

- "the network would refuse this payment now. Ask for a new quote", for a payment
- "the network would refuse this right now. Check the amount and try again", for any other vault change

After you sign a vault change, the API may answer:

- "this transaction wasn't prepared here or has expired. Ask for a new one", if it's past its five minutes or was already sent
- "the network did not accept it. Nothing changed. Ask for a new transaction and try again"
- "the network ran it and it failed, so nothing changed. Transaction " followed by the hash, which you can open on stellar.expert

## The RPC is busy

Stellar's RPC sometimes says its simulation queue is full. The API tries again three times within about three seconds. If it's still full, it answers 503 with a `retry-after` of 5 seconds and "Stellar's RPC is busy. Try again in a few seconds". Nothing was built or sent. Try again.

When the API sends a signed transaction and the network says to try later, it keeps trying every 2 seconds until 5 seconds before the transaction's time limit.

## Too many requests

Each client can make a burst of 6 requests that write, then 12 a minute, and a burst of 60 reads, then 120 a minute. Over that, the API answers 429 with a `retry-after` header and "too many requests. Try again in N seconds".

A 429 on a later request doesn't undo a payment that already went out. Once you've signed and sent, check your activity before you pay again. A recorded schedule run hit the rate limit after its payment had gone out, and the payment still arrived.

## The quote expired

A quote lasts two minutes. After that the review says **This quote expired.** and offers **Get a new quote**, since prices and the vault may have moved. The API answers "the quote has expired. Ask for a new one". The transaction built for the quote carries the same time limit, so even a signed copy sent late can't land.

If you picked a plan and the attempt didn't finish, the review says **This quote can't be signed again.** A quote is fixed to the first plan you build, and the API answers "this quote is already fixed to the" followed by the plan. Get a new quote to pay.

Other answers when you pay:

| Message | Means |
| --- | --- |
| "this quote has already been paid or has expired" | A quote pays once |
| "the vault's owner did not sign it" | The signature isn't the owner's |
| "the transaction differs from the one that was reviewed" | It isn't the transaction built for this quote |
| "a fee-bump transaction is not accepted" | Fee bumps aren't relayed |
| "prices changed since the quote, so this credit can't go ahead: " then the reasons | A plan that borrows failed the [price check](/docs/prices-and-health#when-credit-is-blocked) when you sent it |
| "the run due on " then a date, then "is already being paid by another quote" | Another quote is paying the same scheduled run |
| "that plan cannot be used: " then the reasons | The plan isn't feasible, for example "the vault does not hold enough cash" |

The stranger's signature and the second payment were both refused on testnet ([record](/records/payments/payment-from-credit.json)).

## The demo payer is out for the day

The demo payer pays checkout invoices from a testnet Base key, up to 5 USDC a payment, 5 USDC a day for each vault and 30 USDC a day in total. "Today" here means the last 24 hours.

| Message | What to do |
| --- | --- |
| "the demo payer sends at most 5 USDC. Make an invoice for less" | Make a smaller invoice |
| "the demo payer sends up to 5 USDC a day to each vault, and this vault has N USDC of it left today. Make an invoice for that much or less, or pay from your own Base wallet" | Make an invoice for what's left, or pay it yourself |
| "the demo payer sends up to 5 USDC a day to each vault, and this vault has had its share today. Try again tomorrow or pay from your own Base wallet" | Wait, or pay it yourself |
| "the demo payer has spent today's test funds. Try again tomorrow or pay from your own Base wallet" | Wait, or pay it yourself |
| "the demo payer is out of test USDC. Pay from your own Base wallet instead" | Pay it yourself |
| "the demo payer couldn't send on Base just now. Nothing was sent. Try again" | Try again |
| "the demo payer isn't available on this server" | Pay it yourself |
| "open the invoice before asking for a payment" | Open the invoice's address first |

The **Status** page shows how much the demo payer has left today. Paying from your own wallet needs test USDC and a little ETH on Base, Arbitrum or Ethereum Sepolia, or a little POL on Polygon PoS Amoy. [Get paid with an invoice](/docs/get-paid-with-an-invoice) walks through checkout.

## Income that can't be divided

An incoming payment lands at the invoice's address, and `allocate` divides it by your rule. If your rule is paused or was never set, `allocate` fails. The payment stays delivered and counted, the invoice and its receipt say why it isn't divided yet and what fixes it, and the worker tries again every minute with no end date. The money stays at the invoice's address until it's divided or recovered.

- Set or unpause your rule, then anyone can call `allocate` for that invoice. See [Your income rule](/docs/your-income-rule).
- Or call `recover`, which only you can sign, to take what the address holds without applying the rule.

If the share for your own account can't be sent, for example because you removed your USDC trustline, that part stays in the vault as cash, and the vault's event says how much it kept.

A reported payment that doesn't pay the invoice is refused before it's tracked, with "that transaction doesn't pay this invoice's address", or "that transaction can't be read". An invoice whose address isn't open yet gets "the owner hasn't opened this invoice yet".
