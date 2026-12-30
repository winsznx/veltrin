Your vault is a contract on Stellar testnet that answers to one owner, you: a Stellar account, or a smart account your passkey signs for. Every function that moves money or changes a setting checks the owner's signature first. The API prepares transactions and the worker follows transfers, and neither holds your key. If you start with a passkey and turn on automatic repayment or a schedule, the worker signs those runs with a scheduler key of its own, under a rule you add and within its limits.

This page lists what only your signature can do, what the API and the worker can and can't do, and the risks Veltrin can't remove. Each claim links to the recorded testnet run behind it. Veltrin runs on testnets only, no real money moves, and nothing here has had a third-party audit.

## Only your signature moves money

These vault functions all start by checking the owner's signature. A call signed by anyone else fails on chain. The one exception is one you make yourself: a passkey account can add a rule that lets Veltrin's scheduler key call `repay` or `pay_out` within set limits, as [The scheduler key](#the-scheduler-key) explains.

| Function | What it does |
| --- | --- |
| `deposit` | Moves XLM from your account into the Blend pool as the vault's collateral |
| `withdraw` | Returns collateral to your account, if the pool's health check still passes |
| `borrow` | Borrows USDC from the pool into the vault |
| `repay` | Repays debt from the vault's cash |
| `pay_out` | Burns cash through Circle CCTP for delivery on another chain |
| `borrow_and_pay_out` | Borrows and burns in one call |
| `sell` | Sells collateral on Soroswap, never for less than its minimum |
| `sell_and_pay_out` | Sells, borrows the rest if asked, and burns in one call |
| `withdraw_cash` | Sends cash, never the reserve, to your account |
| `release_reserve` | Turns part of the reserve back into cash |
| `set_rule`, `set_paused` | Sets or pauses your [income rule](/docs/your-income-rule) |
| `open_collection` | Opens the receiving address for an invoice |
| `recover` | Returns what an invoice address holds to you, without applying the rule |

A stranger's `withdraw_cash` was sent to testnet against the earlier demo vault, which runs the same code, as a real transaction. It failed in [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82) and the vault's cash, reserve and rule didn't change ([record](/records/refusals/vault-c8738cdd856c.json)). A second stranger's call made straight to the vault, outside the app, failed the same way in [`2f7993f5`](https://stellar.expert/explorer/testnet/tx/2f7993f523e4f398e4aca6e18a273b6f5c2a49594641dfb43a86ac83af519a07), and that vault's activity listed it as a refused call ([record](/records/activity/outside-app-c8738cdd856c.json)).

The calls that borrow or sell do it in the same call as the burn. If the burn fails, the borrow and the sale roll back with it. A failed burn left the vault's debt unchanged on testnet, with the failed transaction [`3bd0ef21`](https://stellar.expert/explorer/testnet/tx/3bd0ef21abe5f005cfb5aee9cf7c292bf90daf58d0d9de0670fd6a3f2dd18ba1) on the ledger ([record](/records/gate-zero/G0.6.json)).

### The one function anyone can call

`allocate` applies your income rule to what an invoice address has collected. Anyone can call it, so income still gets divided when the worker is down. The caller only picks which invoice. Your rule sets the split, the rule's cap limits how much one invoice repays, and the money can only go to your Blend debt, the vault's reserve or your own account. A caller can choose when it runs, which can change how much debt is still there to repay. Nothing else.

When another account divided an incoming payment first, the worker found that transaction and sent none of its own ([record](/records/settlement/in-settled-by-others.json)). The original run that proved any account can apply the rule, and nothing more, is [G0.7](/records/gate-zero/G0.7.json).

Each invoice address is its own small contract. Its one function, `sweep`, can only be called by the vault that opened it, and it moves everything it holds to that vault.

## A passkey account

When you start with a passkey, your vault's owner is a smart account, a contract whose rules say who signs for it. Each passkey has a rule of its own, so any one of them signs alone, and you can remove one in Settings if you lose its device. A vault function asks the account to authorize the call, and the account grants it only when a matching rule's signer has signed. In recorded runs, with Chrome's virtual authenticator standing in for a phone or a security key, a passkey made its own account, created its vault and signed a deposit, cash and a payment to Base on testnet, and a recovery key then changed the account without the passkey ([record](/records/passkeys/passkey-owner-c8738cdd856c.json)).

- The passkey's private key stays on your device, or in the passkey manager that syncs it. Veltrin gets its public key and the signatures you approve, nothing more.
- A passkey for Veltrin works on veltrin.xyz only. Your device won't offer it to another site, so a lookalike page can't use it.
- smart-account-kit makes every passkey account through one shared deployer whose seed is public, so anyone could put a contract at your passkey's address before you. The page trusts an account only once the transaction that created it, read from the network, shows the kit's deployer, Veltrin's account code, one passkey as the only signer and no policies, and once your passkey's sign-in answer checks out against the key the account holds for it. It checks the same before a recovery key adds a device, and the fee relay sponsors no other kind of account.
- The page signs in your browser. Veltrin's API builds the change, your passkey signs its auth entries, and the fee relay sends them. Before your passkey or recovery key signs, the page builds the change again from what you chose, with the same code the API uses, and refuses any entry that asks for another contract, function or arguments. A payment is checked against the recipient, amount and chain you typed, not the quote's copy of them, and a schedule against the recipient, amount, chain, period and fee limit you entered. Two things still come from Veltrin and rest on you reading the review: how much a plan borrows or sells, and a sale's minimum price. A schedule's total and last day are kept by Veltrin and aren't part of what your account enforces. The network checks your signature on every entry.
- The recovery key is an Ed25519 key made in your browser and shown once. The account holds only its public key, on a rule over calls to the account itself. Anyone with the key can change who signs for your account and move what it and your vault hold, so keep it as safe as the passkey. Veltrin never sees it. You can replace or remove it in Settings.

A passkey prompt shows the site's name, not the call it signs. Before you sign, the app's sheet names the change, such as "Pay 5.00 USDC to 0x1234…abcd", and that label comes from the same app. A wallet shows you the contract, function and arguments itself. So a compromised web app could ask your passkey to sign a change other than the one it names, and your device would not show the difference. The page's own check stops a compromised API, not a compromised page. This is the main thing a passkey trades for not needing a wallet.

Automatic repayment and payout schedules let Veltrin's scheduler key make one kind of call for your vault, under a rule you add and can remove. [The vault policy is new and not audited](#the-vault-policy-is-new-and-not-audited) explains its limits.

## What the API can and can't do

The API holds one Stellar key, Veltrin's fee account, and never yours. It reads the chain, quotes, builds the exact transaction for what you chose, checks your signature on it and relays it. It isn't an open relay. It only sends transactions it prepared itself, for the account that has to sign, before they expire.

For a payment, the API accepts the signed transaction only when all of these hold:

- Its hash matches the transaction prepared for the quote you picked a plan on. Otherwise: "the transaction differs from the one that was reviewed".
- The vault's owner signed it. Otherwise: "the vault's owner did not sign it".
- It isn't wrapped in a fee bump. Otherwise: "a fee-bump transaction is not accepted".
- The quote is under two minutes old and hasn't been paid. Otherwise: "this quote has already been paid or has expired".
- If the plan borrows, the prices still pass the [price check](/docs/prices-and-health#the-price-check) at the moment you send it.

The stranger's signature and the second payment were both refused on testnet, against a real 0.5 USDC payment paid from credit ([record](/records/payments/payment-from-credit.json)).

Other vault changes, such as a deposit or a repayment, go through the same check. The API keeps each one it prepared in its database until its five-minute signing window closes, and relays it once, whichever API instance receives it and even after a restart.

### Routes anyone can call

Some routes need no signature, so each is limited in what it can do.

- `POST /quotes` creates a quote. A quote never moves money.
- `POST /invoices` creates an invoice that isn't payable, listed, exported or watched until you sign the transaction that opens its address. One nobody opens within a day is dropped. A stranger can't put their words on your invoices.
- `POST /schedules` creates a schedule that isn't listed and can't be quoted until you sign its confirmation within ten minutes. The confirmation has sequence number 0, so the network can never accept it. The API checks your signature and drops it.
- `POST /invoices/:id/payments` reports a payment. It's tracked only once the source chain shows a confirmed burn by Circle, minted to and relayed only by Circle's forwarder, with that invoice's address in the hook.

Every route is rate limited per client. See [Limits](/docs/limits).

### The fee account's key

The fee account pays the network fee for calls that a passkey account signs, and for the scheduler key's repayments and scheduled runs, so neither needs XLM. Its relay, `POST /relay`, takes a host function and the auth entries the account signed, and sends them in a transaction only the fee account signs. It sponsors the deploy of a vault with the config Veltrin deploys it with, the deploy of a smart account only the way /start makes one (smart-account-kit's deployer, the smart account code Veltrin supports, one passkey as the only signer, no policies, at the address that passkey's credential id derives), any call to a vault running Veltrin's vault code except a borrow that no quote checked, a smart account's changes to its own rules, signers and policies, and a smart account's USDC transfer into its own vault, which is how a passkey account adds cash. It sponsors no other USDC call. It refuses `execute`, `upgrade` and `remove_policy`, any auth entry that would run on the fee account's own authority, and a call that could cost more than 1 XLM in fees. It pays at most 100 XLM a day and sends at most 300 transactions an hour, and 30 an hour for any one contract, where an account's deployment counts against the account it creates. It sponsors 3 new accounts a day for each connection, counted in memory so no address is stored.

The fee account also sends starter XLM: 20 testnet XLM, once, to each passkey account its own relay deployed, so someone who starts on /start can deposit, borrow and pay without bringing a wallet. It sends to no other address. Before it sends, the API checks that its relay booked the account's deployment and that the account runs the smart account code /start makes, and it books each send under the account's address first, so a retry or a second tab never sends twice. It sends at most 400 XLM a day in all, none while the fee account would hold less than 1,000 XLM, which it keeps for fees, and logs when that floor stops a send. It refuses on any network but testnet, checked both in its own config and against the passphrase its RPC answers with. The transfer carries the fee account's authority for that one call alone, and it never asks Friendbot or any faucet. One connection can get 3 accounts and 60 XLM a day. A script spread over many addresses can use up the day's 100 XLM of fees and 400 XLM of starters, which stops sponsoring for everyone until the 24-hour windows move on, and can't take more than that.

Whoever took over the API would hold that key, so they could spend or send all its test XLM. They couldn't sign for an account or move a vault's money, since every call the relay sends still carries the account's own signature, and the network checks it.

### The demo payer's key

The API's other key is the optional demo payer, a testnet Base key that pays checkout invoices so you can watch income arrive without Base funds of your own. It sends at most 5 USDC a payment, 5 USDC a day to any one vault, and 30 USDC a day in total. Whoever took over the API could spend that key's test USDC. They still couldn't move a vault's money.

## What the worker can and can't do

The worker holds three testnet keys. A Stellar key submits the CCTP mints of invoice payments, which Circle's forwarding service doesn't deliver to Stellar, and `allocate`, and an EVM key submits `receiveMessage` on the destination chain. Neither can move a vault's money. The third is the scheduler key, which can, within rules owners add.

- CCTP accepts each message once and mints to the recipient the burn named, so the worker can't redirect a payment or deliver one twice.
- On a vault a Stellar account owns, it never burns. You sign every burn, and the worker only follows it. On a passkey account's vault, it signs the burn of each scheduled run with the scheduler key.
- `allocate` applies your rule, whoever calls it.

A compromised worker could stop working, spend its own gas, or deliver messages early. It couldn't redirect a payment. With the scheduler key it could make the calls your rules allow, and no others. If it stops, anyone holding Circle's attestation can finish a delivery, as [What happens when something fails](/docs/when-something-fails#circle-doesnt-deliver-the-mint) explains.

### The scheduler key

The scheduler key acts only for a vault whose smart account installed a rule naming it, and signs alone, with nothing from you per run.

- With automatic repayment on, it calls `repay` once a day, up to your cap, from the vault's cash to its own debt ([record](/records/policy/automatic-repayment-674f0e440032.json)).
- With a schedule, it calls `pay_out` on each due date, which burns the vault's USDC for the one recipient on the one chain you chose, up to a run's amount plus a fee allowance ([record](/records/policy/scheduled-payout-rule-674f0e440032.json)). The rule holds each run to those limits. The schedule's total limit and last run are kept by the API, not by the rule.

It holds no XLM, since the API's fee relay pays its fees. Removing the rule takes away all it can do for your vault. No rule can name it on a vault a Stellar account owns, so there it can do nothing.

Relaying a payout costs the worker gas, and anyone can sign a payout straight to their own vault. So for payouts made outside the app, the worker relays only those from 1 USDC, and at most 5 a vault in any 24 hours.

## The API checks prices before credit

Credit depends on the price of XLM, so before it lends the API checks the Blend pool's own price against RedStone. The pool reads Reflector's price, so Reflector can't check it. The pool's price has to be under 15 minutes old and within 200 basis points of RedStone's fresh price. If it isn't, new credit stops and the app says which check failed. Paying from cash and selling don't depend on this check. [Prices and health](/docs/prices-and-health) has the full rules and the recorded readings.

The price check runs in the API, not in the contract. If you call the vault directly and skip the API, Blend still refuses a borrow that would leave the position unhealthy, and the vault still refuses a sale that returns less than its minimum. The freshness and deviation checks, the two-minute quote and a schedule's run limits don't apply.

## The vault policy is new and not audited

The vault policy lets a smart account's scheduler key make one vault call, `pay_out` to one recipient on one chain or `repay`, up to a cap per call and at most once a period, with no owner signature. It's new Veltrin code and it has not been audited. A gate run on testnet paid twice with the scheduler key alone and, in simulation, refused a payment over the cap, to another address, to another chain, with a fee limit over the cap, too early, and to another vault function. Once the owner removed the schedule's rule, the next payment was refused ([record](/records/policy/vault-policy-674f0e440032.json)). A second run repaid a vault's debt from its cash with the scheduler key alone, then, also in simulation, refused a repayment over the cap, another vault function and a second repayment too early, and refused the next repayment once the rule was removed ([record](/records/policy/vault-policy-repay-674f0e440032.json)).

A schedule is revoked by removing its whole context rule with `remove_context_rule`. Removing only the policy with `remove_policy` would leave the scheduler free to make any call to the vault, so Veltrin never does it and its fee relay won't pay for it. Automatic repayment uses the policy, as the worker's section above explains. See [Contracts](/docs/contracts#the-vault-policy).

## What Veltrin can't protect you from

- Losing your key. Your Stellar key controls the vault. Nothing in Veltrin can recover it, or stop someone who has it.
- Signing the wrong transaction. If the API or the web app were tampered with, they could ask you to sign something else. Your wallet shows the contract, function and arguments before you sign, and that's the defence. Veltrin keeps each transaction to one contract call so it's short to read.
- The Blend pool's admin. Blend's official v2.1 factory deployed the pool new vaults use, `CB5IEISP…`, and Blend's official testnet backstop backs it, but Veltrin's pool admin key administers it. With that key Veltrin could freeze the pool or change its parameters, and a wrong reserve setting could let a borrow through that should fail, or get a vault liquidated. The same account deposited the backstop's LP tokens for this pool and could queue them for withdrawal, which would stop the pool lending. It's one plain key, and Veltrin runs no liquidation bot for the pool. Its price comes from Reflector, through Veltrin's deployment of Blend's oracle-aggregator, and no key can re-point it. Blend publishes that aggregator as an [example that hasn't been audited](https://github.com/blend-capital/oracle-aggregator#readme). Vaults made earlier use two retired pools: `CDTNXULE…`, Veltrin's own deployment of Blend v2.1's contracts, and `CAPBMXIQ…`, which a third party administers and prices. See [Contracts](/docs/contracts).
- Circle. Circle's attestation service signs every CCTP message, and Circle sets the fee within the most you agreed to. If it stops, transfers wait. Veltrin trusts CCTP not to mint without a burn or refuse a valid one, as every CCTP user does.
- A thin market. A sale goes through Soroswap's XLM and USDC pair. A pair that's thin, or moved before the quote, gives a poor price. The review shows the cost against the oracle's price, and you can decline. No sale is refused for that cost alone.
- Liquidation. If XLM falls far enough, Blend can liquidate part of your collateral. See [Prices and health](/docs/prices-and-health#liquidation-risk-on-blend).

## Testnet only

Veltrin runs on Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. Nothing in it holds real money. The worker and the demo payer sign with disposable testnet keys, funded from testnet faucets, that live only in the server's environment and never in the repository. [Chains and testnet](/docs/chains-and-testnet) covers what testnet means for the balances you see.
