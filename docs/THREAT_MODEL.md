# Threat model

What each party can do to a vault, what stops them, and what's left. Veltrin runs on testnets
only and hasn't had a third-party audit.

## The owner

The owner's Stellar key controls the vault: deposit and withdraw collateral, borrow, repay, sell,
pay out, set or pause the rule, release the reserve, open invoice addresses, and `recover` an
invoice address's funds without applying the rule. Losing that key loses the vault. Nothing in
Veltrin can recover it or stop a thief who has it.

The owner can call the vault directly and skip the API. Then none of the API's checks apply: the
price freshness and deviation checks, the quote's two-minute expiry and the run limits of a
schedule. Blend still refuses a borrow that would leave the position unhealthy, and the vault
still refuses a sale that returns less than its minimum.

## Any account calling `allocate`

`allocate` is open to anyone, so income gets divided even when the worker is down. The caller
picks only which invoice to allocate. The split comes from the owner's rule, the debt repaid per
invoice is capped by the rule, and the money can go only to Blend debt, the vault's reserve, or
the owner. A caller can choose when it happens, which can change how much debt is still there to
repay. Nothing else.

## The API

The API holds no Stellar key and never the owner's. Its only key is the optional demo payer, a
testnet Base key that pays checkout invoices up to 5 USDC a payment and 30 USDC a day. In
`compose.yaml` it is the worker's Base key, so whoever takes over the API process can spend that
key's test USDC and stall the mints the worker relays itself. They still can't move a vault's
money. The API quotes, builds the exact transaction for a quote, checks that the
vault's owner signed that transaction, and relays it. A stranger's signature, a changed
transaction, an expired quote or a second payment of the same quote is refused, and each of those
is in `evidence/payments/`. The same holds for the owner actions it builds, which it keeps in the
database until their five-minute signing window closes, so it relays each one once, whichever API
instance receives it and even after a restart.

If the API or the web app were compromised, they could ask the owner to sign a different
transaction. The owner's wallet shows the contract, function and arguments before signing, and
that's the only defence. Veltrin can't remove that risk, only keep each transaction to one call
so it's easy to read.

Anyone can call these routes without a signature, so each is limited:

- `POST /quotes` creates a quote row. Writes are rate limited to a burst of 6, then 12 a minute per
  client. `TRUST_PROXY` decides whether the client is read from `X-Forwarded-For`.
- `POST /invoices` creates an invoice row that isn't payable until the owner signs the transaction
  that opens its address. Anyone who could get the owner to open one would only send money to the
  owner. Until its address is open the invoice isn't in the vault's list, its CSV or the worker's
  watch, and its PDF is refused, so a stranger can't put their words on the owner's invoices. One
  nobody opens within a day is dropped.
- `POST /schedules` creates a schedule that isn't listed and can't be quoted until the owner signs
  its confirmation, a transaction that's checked and dropped. It has sequence number 0, so the
  network can never accept it, and a signature that arrives after its ten-minute time bound is
  refused. Without that, a stranger could put their own address in the owner's
  list of runs to sign.
- `POST /schedules/:id/cancel` builds a cancellation and stores nothing. The confirmation is checked
  against what the signed transaction says, so a stranger asking again can't block the owner's.
- `POST /invoices/:id/payments` reports a payment, which is tracked only once the source chain shows
  a confirmed burn of its USDC by Circle's messenger, minted to and relayed only by Circle's
  forwarder, with that invoice's address in the hook.

## The worker

The worker holds two testnet keys: a Stellar key that submits CCTP mints and `allocate`, and an
EVM key that submits `receiveMessage` on the destination chain. Neither key can move vault money.
CCTP accepts each message once and mints to the recipient the burn named. `allocate` applies the
owner's rule. A compromised worker could stop working, spend its own gas, or deliver messages
early. It couldn't redirect a payment.

Every burn names any caller and asks Circle to forward the mint, so Circle's forwarder usually
delivers it. The worker submits it itself only after two minutes without a delivery. Then it pays
EVM gas in USDC through Circle's paymaster, with user operations sent to Pimlico's public bundler.
If all of those fail, anyone holding the attestation, including the recipient, can submit the
mint. Payers on an EVM chain use the same paymaster and bundler, and on Ethereum Sepolia the
bundler accepted their operations and then dropped them unmined, so inbound payments from there
aren't offered.

## Circle

Circle's attestation service signs every CCTP message. If it stops, transfers wait, and after six
hours without an attestation the worker moves the transfer to `ACTION_REQUIRED`. Circle sets the
fast transfer fee within the `maxFee` the owner reviewed. Circle could in principle mint without a
burn or refuse a valid one. Veltrin trusts CCTP for that, as every CCTP user does.

## The Blend pool

The pool, `CAPBMXIQ…`, was deployed by Blend's official factory, but a third party administers it
and runs the oracle that prices it. They could change prices, freeze the pool, or change its
parameters. A wrong price could let a borrow through that should fail, or get the vault
liquidated. Before lending, the API checks that the pool's price is under two hours old and within
200 basis points of two independent feeds. That check runs only in the API, not in the contract.

## The price feeds

Reflector and RedStone are read only by the API, to check the pool's price. They don't move money.
If either is stale, wrong or missing, the API refuses new credit until both are fresh again.
Paying from cash and selling don't depend on them.

## Soroswap

A sale goes through Soroswap's router to the XLM and USDC pair. The quote sets a minimum out at 1%
below the price it quoted, and the vault refuses a swap that returns less. The review also shows
what the sale gives up against the pool's oracle price. No sale is refused for that cost: a pair
that's thin or moved before the quote gives a poor price, which the owner sees and can decline.

## Schedules

A schedule never pays by itself. Each run is a quote the owner reviews and signs. A run claims its
due date when it's sent, so two quotes for one run can't both pay. The claim is released only once
the run's transaction can no longer land: refused by the network, or found expired or failed by
the worker. A missed run is skipped after
three days and never caught up. To stop a schedule, the owner stops signing its runs.
