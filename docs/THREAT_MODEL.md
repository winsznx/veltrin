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

## A passkey owner

A vault can be owned by a smart account, a contract whose rules say who signs for it. A rule with no
policy needs every signer on it, so each passkey has a rule of its own over everything the account
does, and any one of them signs alone. A lost device's passkey keeps that power until the owner
removes its rule in Settings, signed by a passkey that stays. Losing every device that holds a passkey
loses the account, unless the owner saved a recovery key.

The recovery key is an Ed25519 key made in the browser and shown once. It's the one signer of a
rule over calls to the account itself. Those include `execute`, so whoever holds it can change the
account's signers and rules, and move what the account and its vault hold. Veltrin never sees it and
can't revoke it for the owner. The owner removes or replaces it in Settings with a passkey signature.
A replacement goes on first, stays on screen whatever the network answers, and the old key comes off
only after the owner says the new one is saved.

smart-account-kit deploys every passkey account through one shared deployer whose seed is public,
so anyone can deploy at a passkey's derived address first, with signers or policies of their own,
paying their own fee. The page trusts an account only once the transaction that created it, read
from RPC or Horizon, shows the kit's deployer, Veltrin's account code, one passkey as the only signer,
no policies and a salt derived from that passkey's credential id. On /start that signer must be the
passkey just made. At sign-in the passkey's answer must verify against the key the account holds for
its credential id, so a front-run account with someone else's key beside the right id is refused.
The API only names the deployment transactions, so a lying API can stop a sign-in but can't pass a
bad account. The page checks the same before a recovery key adds a device.

Whether a signature counts is decided by two contracts Veltrin doesn't own: a WebAuthn verifier for
passkeys and an Ed25519 verifier for the recovery and scheduler keys, both from smart-account-kit's
deployment manifest. A verifier that approved a bad signature would open every passkey account.
`pnpm check:sources` fails if the code either one runs isn't the code that manifest lists.

A passkey works only on veltrin.xyz, so a lookalike site can't use it. The page signs auth entries
in the browser and the fee relay sends them. A passkey prompt names the site, not the call, so the
only description the owner sees is the app's own label for the change. The API builds each change,
so before the passkey or the recovery key signs, the page builds the call itself from what the
owner chose, with the builders the API uses, and refuses any of the account's entries whose root
invocation isn't that contract, method and arguments. A payment is held to the recipient, amount and
chain the owner typed in that browser tab, never to the quote's own copy of them, and a quote made
anywhere else isn't signed for. From the quote it takes only Circle's fee, refused over 1 USDC, and
what the plan borrows or sells, which must fit the kind of plan picked and is shown on the review. How
much a sale sells and its minimum price are the API's figures, so a hostile API could set a poor
price there that only the review shows. A schedule's rule is held to the recipient, amount, chain,
first day and period the owner chose, no more than an hour early, and to the most they let each run
pay Circle. Its total and last day aren't in the rule, so nothing on chain enforces them. A repayment
rule is held to the cap they typed, once a day. Both must name an Ed25519 scheduler key, and a removal
can never take out the rule the passkey is signing under. The page can't tell that a scheduler key is Veltrin's,
but the rule's limits bound what any key under it can do. A vault call must be on one of the
addresses the account's vault can have. Nested invocations aren't checked, since each is a call
the root's own code makes. So a compromised API can't get another payment, cap or rule signed. If the web
app itself were compromised, it could ask the passkey to sign a different change, and unlike a
wallet's prompt, nothing outside the app would show it.

## Any account calling `allocate`

`allocate` is open to anyone, so income gets divided even when the worker is down. The caller
picks only which invoice to allocate. The split comes from the owner's rule, the debt repaid per
invoice is capped by the rule, and the money can go only to Blend debt, the vault's reserve, or
the owner. A caller can choose when it happens, which can change how much debt is still there to
repay. Nothing else.

## The API

The API never holds the owner's key. It holds two keys of its own. The fee account, a Stellar
key, pays network fees through the fee relay for calls that a smart account signs and for the
scheduler key's calls, so neither needs XLM. The relay sends only a host function with the auth
entries the account signed: a vault deployed with Veltrin's config, a smart account deployed only
the way /start makes it (smart-account-kit's deployer, Veltrin's supported account code, one passkey
as the only signer, no policies, at the address that passkey's credential id derives), a call to
a vault with Veltrin's code and config that its owner signed and that changes something, except a borrow
that no quote checked, a smart account's changes to its own
rules, signers and policies, and a smart account's USDC transfer into its own vault, which is how
a passkey account adds cash. It refuses `execute`, `upgrade` and `remove_policy`, any entry that
would run on the fee account's own authority, a call with no signature from the account it acts for, a call
that changes nothing, a call that could cost more than 1 XLM in fees, and
more than 100 XLM a day or 300 transactions an hour, 30 for any one contract, where an account's
deployment counts against the account it creates and not the kit's shared deployer. It sponsors 3
new accounts a day for each connection, counted in the API's memory so no address is stored, and
a deployment that fails doesn't count. The fee account
also sends 20 testnet XLM once to each passkey account its relay deployed, so a visitor without a
wallet can deposit, borrow and pay. It sends to no other address, books each send under the
account's address before building it so a retry never sends twice, stops at 400 XLM a day and
while the fee account would hold less than 1,000 XLM, and refuses on any network but testnet.
One connection can still get 3 accounts a day, each with its 20 XLM starter, and up to 30 sponsored
calls an hour for every contract it controls. A script spread over many addresses can use up the
day's 100 XLM of fees and 400 XLM of starters, which stops sponsoring for every visitor until those
24-hour windows move on. It can't take more than that from the fee account. Whoever takes over
the API process holds the fee account's key, so they can spend or send all its test XLM, and send
or hold back a call an account signed while its signature lasts. They can't forge an account's
signature, since the network checks each entry's own, and they can't get the page to sign a call the
owner didn't ask for, since the page holds each entry against the call it built, as above. A
compromised web app could.

The other is the optional demo payer, a
testnet Base key that pays checkout invoices up to 5 USDC a payment and 30 USDC a day. In
`compose.yaml` it is the worker's Base key, so whoever takes over the API process can spend that
key's test USDC and stall the mints the worker relays itself. They still can't move a vault's
money. The API quotes, builds the exact transaction for a quote, checks that the
vault's owner signed that transaction, and relays it. A stranger's signature, a changed
transaction, an expired quote or a second payment of the same quote is refused. The first and the
last were refused on a real payment, in `evidence/payments/`, and tests cover the other two. The same holds for the owner actions it builds, which it keeps in the
database until their five-minute signing window closes, so it relays each one once, whichever API
instance receives it and even after a restart.

If the API or the web app were compromised, they could ask the owner to sign a different
transaction. The owner's wallet shows the contract, function and arguments before signing, and
that's the only defence. Veltrin can't remove that risk, only keep each transaction to one call
so it's easy to read.

Reads need no signature either. Anyone who knows a vault's address, which is public on chain, can list
its receipts, invoices and schedules, with titles, notes, recipients and amounts. Nothing in Veltrin
hides them.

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

The worker holds three testnet keys. A Stellar key submits CCTP mints and `allocate`, and an
EVM key submits `receiveMessage` on the destination chain. Neither can move vault money.
CCTP accepts each message once and mints to the recipient the burn named. `allocate` applies the
owner's rule. A compromised worker could stop working, spend its own gas, or deliver messages
early. It couldn't redirect a payment. The third is the scheduler key, which signs repayments and
scheduled payouts within the rules smart accounts gave it, covered under the vault policy's
scheduler below.

Every burn lets any caller deliver the mint. A payout also asks Circle to forward it, so Circle's
forwarder usually delivers it, and the worker submits it itself only after two minutes without a
delivery. Circle's forwarding service doesn't deliver to Stellar, so for income the worker submits the
mint each time with `mint_and_forward`. While it's down, income waits until it's back or until anyone
holding the attestation makes that call. For a payout it relays, it pays
EVM gas in USDC through Circle's paymaster, with user operations sent to Pimlico's public bundler.
Gasless calls use EntryPoint v0.8, which has a disclosed griefing issue fixed in v0.9, because Circle's
paymaster supports only up to v0.8.
If all of those fail, anyone holding the attestation, including the recipient, can submit the
mint. The demo payer uses the same paymaster and bundler on Base. A payer at checkout sends from
their own wallet and pays gas in ETH, which is how the recorded payment from Ethereum Sepolia was
sent.

## Circle

Circle's attestation service signs every CCTP message. If it stops, transfers wait, and after six
hours without an attestation the worker moves the transfer to `ACTION_REQUIRED`. Circle sets the
fast transfer fee within the `maxFee` the owner reviewed. Circle could in principle mint without a
burn or refuse a valid one. Veltrin trusts CCTP for that, as every CCTP user does.

## The Blend pool

New vaults use `CB5IEISP…`, a pool that Blend's official v2.1 factory deployed on testnet, backed
by Blend's official testnet backstop. The factory deploys only Blend's own pool code, and the
backstop, its Comet pool and the emitter are Blend's. Veltrin's pool admin key administers the pool.
It's one plain Stellar key, `GC2HCGOTM4FD7D5LSYGURQ73DTSWZGRKMEBCCLDM2MW7PKNDCCIT4HZM`, with no second
signer and no delay of its own. With that key Veltrin could freeze the pool
with `set_status`, change its backstop take rate, position limit and minimum collateral, change
emissions, hand the admin role on, or queue a change to a reserve's settings, which Blend makes
wait a week now that the pool is out of setup. The key can't change the pool's oracle, which Blend
fixes when the pool is created. A wrong reserve setting could let a borrow through that should
fail, or get a vault liquidated. The same account deposited the 500 BLND:USDC LP tokens the Blend
team sent for this pool's backstop. It could queue them for withdrawal, and once enough is queued,
Blend's `update_status` takes the pool off active and it stops lending. Veltrin runs no liquidation bot,
which Blend tells pool creators to do, so a vault whose health fell below 1 could sit there and its
debt go bad, unless somebody else liquidated it. Once somebody does start one, the pool refuses the
vault's repayments, new collateral, withdrawals of XLM and borrowing until it ends, and the vault has no
call to fill or cancel it. So an owner with enough cash to clear the debt still loses collateral. They can
withdraw or pay out that cash. After 500 ledgers anyone can remove an unfilled auction. The app warns
once health is under the owner's floor of 1.25, only while someone is looking.

The pool's oracle is Veltrin's deployment of Blend's oracle-aggregator, `CC3HDO7L…`, which reads Reflector's external USD
feed. Blend publishes that contract as an example that hasn't been audited. Its admin is its own address, so no key can add, change or re-point an asset. Reflector's
publishers set the price the pool uses. Before lending, the API checks that the pool's price is
under 15 minutes old and within 200 basis points of RedStone, the one feed that reads nothing the
pool's oracle reads. RedStone's price counts as current for its published heartbeat plus an hour, 25
hours for XLM and 13 for USDC. While RedStone runs, a pool price more than about 2.5% wrong stops new
credit. If RedStone stopped and the pool's price went wrong in a way that matched RedStone's last one,
credit could go on against it for up to 25 hours. That check runs only in the API, not in the contract.

Vaults made earlier on 28 Dec 2026 used `CDTNXULE…`, Veltrin's own deployment of Blend v2.1's
contracts, with code matching Blend's own v2.1 deployment byte for byte. It isn't part of Blend's
official testnet deployment, and Veltrin held every role in it: the pool's admin, the backstop's
tokens and the emitter's. It's retired: the API lends nothing new against it, and its vaults can
still repay and withdraw there.

The vaults made before 28 Dec 2026 use `CAPBMXIQ…`, a Blend v2 pool deployed by Blend's official
factory for a third party who administers it and runs the mock oracle that prices it. That party
could change prices, freeze the pool, or change its parameters. The pool is retired: the API lends
nothing new against it, and its vaults can still repay and withdraw there.

Blend retired v2 after an exploit on mainnet on 25 Aug 2026. A bug in Comet v1.0 let someone swap a
token for itself and take about 717,000 USDC from the BLND:USDC pool behind v2's backstop, which put
every v2 pool on ice ([Blend's v2.1 proposal](https://github.com/blend-capital/blend-contracts-v2/discussions/64),
[Comet's fix](https://github.com/CometDEX/comet-contracts-v1/pull/12)). v2.1 keeps v2's audited
code and puts its backstop on [Comet v1.1.0](https://github.com/CometDEX/comet-contracts-v1/releases/tag/v1.1.0),
which refuses such swaps. Veltrin left v2 only on 28 Dec 2026. The risk that remains is of the same kind:
the pool Veltrin uses depends on a backstop whose token is a Comet pool, and a new fault there could stop it lending.

## The price feeds

RedStone, and for the retired pool Reflector too, are read only by the API, to check the pool's
price. They don't move money. If a feed the check needs is stale, wrong or missing, the API refuses
new credit until it's fresh again.
Paying from cash and selling don't depend on them.

## Soroswap

A sale goes through Soroswap's router to the XLM and USDC pair. The quote sets a minimum out at 1%
below the price it quoted, and the vault refuses a swap that returns less. The review also shows
what the sale gives up against the pool's oracle price. No sale is refused for that cost: a pair
that's thin or moved before the quote gives a poor price, which the owner sees and can decline.

The vault takes the router's own count of what a sale returned, the last amount
`swap_exact_tokens_for_tokens` gives back, and doesn't measure its USDC before and after. The
minimum-out check, the `Sold` event's `received` and a payout's `sold` all use that count. A router
that overstated it couldn't make the vault pay out more than it holds, since every payout checks the
vault's real USDC balance first, but it could pass a sale that returned less than the minimum, and
the events would carry its number. The router is the Soroswap router in the vault's config, fixed
when the vault was deployed, so this trusts that router as far as the swap itself already does.

## Schedules

A schedule on a vault an account owns never pays by itself. Each run is a quote the owner reviews
and signs. A run claims its
due date when it's sent, so two quotes for one run can't both pay. The claim is released only once
the run's transaction can no longer land: refused by the network, or found expired or failed by
the worker. A missed run is skipped after
three days and never caught up. To stop a schedule, the owner stops signing its runs. A schedule
on a vault a smart account owns pays without the owner, under the policy below.

## The vault policy's scheduler

The vault policy, `contracts/stellar/vault-policy`, is new Veltrin code and has not been audited.
It lets a smart account that owns a vault give a scheduler key one vault call, `pay_out` to one
recipient on one CCTP domain or `repay`, with a cap per call, a fee cap, a start time and a least
period between calls. Someone holding the scheduler key can make that call at most once a period,
up to the cap, and nothing else: another function, another contract, another recipient or chain,
a larger amount or fee limit, or an early call is refused. They can't change the limits, since
only the smart account can write its record, and the policy has no admin and no upgrade.

The owner revokes a schedule by removing its whole context rule with `remove_context_rule`.
Removing only the policy with `remove_policy` would leave the scheduler a signer of a rule scoped
to the vault with no policy on it, and the account would let that key alone make any call to the
vault. Veltrin never calls `remove_policy`, its fee relay refuses to sponsor it, and a test shows
what it would leave behind. An owner who calls it from their own wallet would hand the scheduler
the vault.

With a `Repay` schedule, a stolen scheduler key can only spend the vault's cash on its own debt,
up to the cap once a period. The vault repays at most what it owes and the repayment goes to the
pool, so nothing leaves the owner's position. The worst it can do is use cash the owner meant for
a payment, which the owner gets back by borrowing again. A gate run on testnet repaid with the
scheduler key alone and, in simulation, refused a repayment over the cap, another vault function, an early
repayment, and any repayment once the rule was removed, in
`evidence/policy/vault-policy-repay-674f0e440032.json`.

Circle's forwarder keeps the whole fee limit a payment allows, so a scheduler that passed the cap
as each payment's fee limit would pay up to the cap in fees. A scheduler should pass Circle's
quote. The API asks for a fee cap of three times Circle's quote when it builds a payout schedule's
rule, and the worker passes the run's quote as its fee limit. A payout schedule's rule pays from the
vault's cash only, since the scheduler can call `pay_out` and nothing that borrows or sells. With a
`PayOut` schedule, a stolen scheduler key can pay the schedule's one recipient on its one chain, at
most once a period, up to the run's amount plus the fee cap, and Circle keeps whatever fee limit it
passes. The schedule's total limit and last run live in the API, not the policy, so such a key
could keep paying past them until the owner removes the rule.

Veltrin's worker holds the scheduler key that automatic repayment rules and payout schedules name.
It's a key of its own, kept only in the worker's environment and apart from the keeper and fee keys,
and it holds no XLM, since the API's fee relay pays its fees. Every rule it can act under is a
`Repay` or `PayOut` schedule a smart account installed for one vault, so a stolen scheduler key can
do what the paragraphs on each say and no more, and an owner who removes the rule takes away all it
can do for that vault. The API turns a repayment rule on only once the chain shows the cap, period, vault and key it asked
for. It turns a schedule on only with the transaction that added that schedule's own rule, whose name carries the
schedule's id, and one rule pays for one schedule ever, so nobody can restart a schedule by copying its terms. The worker reads the rule again before each repayment and repays at most the vault's cash,
its debt and the cap. The deployed worker repaid a vault this way in
`evidence/policy/automatic-repayment-674f0e440032.json`, and paid a weekly schedule's first run in
`evidence/policy/scheduled-payout-rule-674f0e440032.json`.
