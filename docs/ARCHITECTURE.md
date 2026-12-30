# Architecture

Veltrin has three contracts on Stellar, a settlement worker, an API and a web app. The contracts
hold the money and enforce the owner's rules. A vault's owner is either a Stellar account, which
signs in a wallet, or a smart account, which signs with a passkey. On a vault a Stellar account owns,
the owner signs every payout. A passkey account can also add rules that let one key of Veltrin's,
the scheduler key, repay the vault's debt or pay a schedule without asking again, within limits a
contract enforces. Any account can finish a transfer the worker leaves halfway.

```
   owner's wallet (Varial, formerly Freighter)     passkey
                 │ signs a transaction                │ signs a smart account's auth entries
                 ▼                                    ▼
 web app ──► API ──────────────────────────► fee relay, in the API, pays the fee
              │  │                                    │
              │  └──────────► Stellar RPC ◄───────────┘
              │                    │
              │                    ▼
              │       smart account ──► vault ──► Blend pool, Soroswap, CCTP TokenMessengerMinter
              │        │  checks each       ▲
              │        └► vault policy      │ allocate (anyone)
              ▼                             │
           Postgres ◄── worker ─────────────┤ signs with the scheduler key, through the fee relay
                          │                 │
                          ├─► Circle Iris (attestations)
                          ├─► EVM chain: MessageTransmitterV2.receiveMessage, when Circle's forwarder hasn't
                          └─► Stellar: CctpForwarder.mint_and_forward, for every payment coming in
```

## The pieces

- `contracts/stellar/vault`: one per owner. It holds XLM collateral and USDC cash, borrows from a
  Blend v2.1 pool, sells through Soroswap, burns through CCTP, and divides income by the owner's
  rule. `config` names every contract it calls. They're fixed at deploy, so no caller can swap in
  another pool, router or messenger. Its address comes from the owner's account and a salt, which
  changed with each vault code and with each pool new vaults moved to ("veltrin vault 1" to "6"), so
  `GET /accounts/:account/vault` looks at every salt and returns the newest vault deployed.
- `contracts/stellar/collection`: one per invoice, deployed by the vault with `open_collection`.
  It has a single function, `sweep`, which only its vault can call, and which moves everything it
  holds to the vault.
- `contracts/stellar/vault-policy`: one for every passkey account, with no admin and no upgrade. A
  smart account names it on a context rule beside the scheduler key. It then lets that key make one
  vault call, `repay` or `pay_out` to one recipient on one chain, up to a cap, at most once a period.
  It's new, and no one outside Veltrin has audited it.
- The smart account a passkey owns isn't Veltrin's code. It's OpenZeppelin's stellar-accounts
  v0.8.0, deployed by Stellar's smart-account-kit, and it checks signatures through that kit's
  WebAuthn and Ed25519 verifier contracts.
- `apps/api`: quotes, builds the exact transaction for a quote, checks the owner's signature and
  relays it, serves receipts, invoices with their PDF and CSV, schedules and the chain registry.
  Its fee relay sends a passkey account's calls and the scheduler key's, and pays their fees. It
  never holds the owner's key. It holds two of its own: the fee account's Stellar key, which the
  relay signs with and which sends each new passkey account its starter XLM, and the optional demo
  payer, a testnet Base key that pays checkout invoices.
- `apps/worker`: takes up to four transfers at once from Postgres, each under its own lease, and
  follows each one through the states below a step at a time, so one slow mint doesn't hold up the
  others. Its own mints on one EVM chain go out one at a time. Every minute, beside that, it sweeps
  invoice addresses that hold at least 0.10 USDC no transfer is following, such as a straight USDC
  transfer. It also reads the burns Circle's messenger logged on each EVM chain, and follows any of
  0.10 USDC or more into an invoice that nobody reported. It saves each sweep before sending it and, once it lands, records what it moved, so the
  invoice counts that payment. With the scheduler key it also repays debt and pays schedules
  for passkey accounts that added a rule for it. It reads each vault's events, so payouts and refused
  calls made outside the app show in the activity too. It holds three keys: a Stellar one for mints
  and `allocate`, an EVM one for `receiveMessage`, and the scheduler key.
- `packages/chains/src/registry.ts`: the EVM chains, each with its CCTP domain, contracts and the
  evidence file proving each direction. The planner, the pay screen, checkout, receipts and the
  landing's hub read only from here, so a chain without proof isn't offered.

## A payout

This is a payout from a vault a wallet owns. With a passkey, the API returns auth entries instead of a
transaction, the passkey signs them, and the fee relay sends the call.

```
owner          web app / API                 vault                 Circle         EVM chain
  │  amount, chain │                            │                     │                │
  │───────────────►│ POST /quotes               │                     │                │
  │                │ reads cash, Blend position, prices, pool route   │                │
  │◄───────────────│ cash, sell, borrow and mixed plans               │                │
  │  picks a plan  │ POST /quotes/:id/transaction                      │                │
  │◄───────────────│ one transaction                                  │                │
  │  signs         │ POST /payments: same tx, owner's signature,      │                │
  │───────────────►│ prices checked again, run claimed if scheduled   │                │
  │                │───────────────────────────►│ borrow or sell,     │                │
  │                │                            │ deposit_for_burn    │                │
  │                │  worker: burn seen ─────────────────────────────►│ attestation    │
  │                │  Circle's forwarder, or the worker after 2 min ──────────────────►│ mint
  │                │  worker: mint seen, RECONCILED                    │                │
```

The burn names any caller and asks Circle to forward the mint. The worker submits
`receiveMessage` itself, paying gas in USDC through Circle's paymaster, only when no delivery shows
up within two minutes.

The vault does the borrow or the sale and the burn in one call (`pay_out`, `borrow_and_pay_out`,
`sell_and_pay_out`), so a failed burn rolls back the borrow and the sale with it.

## Income

```
payer (EVM)          Circle           worker, or anyone               vault
  │ depositForBurn to the invoice's collection, through CctpForwarder's hook
  │──────────────────►│ attestation    │                               │
  │                   │                │ CctpForwarder.mint_and_forward ─► collection holds USDC
  │                   │      (Circle's forwarding service doesn't deliver to Stellar)
  │                   │                │ allocate(collection), any account
  │                   │                │──────────────────────────────►│ sweep, then repay, reserve, pay the owner
```

`allocate` applies the rule the owner set: a share in basis points repays Blend debt up to a cap
per invoice, a share tops up the reserve, and the rest goes to the owner's Stellar account. If
that transfer fails, for example because the owner removed their USDC trustline, the rest stays
in the vault as cash and the event says so. Any account can call it, because the split is fixed
by the vault and the money can only go to the vault, its debt or its owner.

## The transfer state machine

`packages/domain/src/transfer.ts` says which moves between states are allowed. The worker and the API
ask for a move, and `packages/store/src/transfers.ts` refuses one that isn't on that list.

```
SOURCE_SUBMITTING ─► SOURCE_UNKNOWN ─► SOURCE_REJECTED
        │                  │
        └────────┬─────────┘
                 ▼
        ATTESTATION_PENDING ─► ATTESTED ◄─► DESTINATION_SUBMITTING
                                   │                 │
                                   └──► DELIVERY_CONFIRMED ◄─► ALLOCATING
                                               │                   │
                                               └──► RECONCILED ◄───┘

Any state from ATTESTATION_PENDING on can move to ACTION_REQUIRED.
```

- For a transfer, the worker writes a Stellar transaction's hash before it sends it. After a crash it
  looks the hash up and carries on. Its own EVM mint isn't written first: the next worker finds it
  through Circle's attestation, and CCTP accepts each message once. A repayment or a scheduled run
  can't go out twice, since the vault policy lets one through a period.
- `SOURCE_UNKNOWN` means the burn was signed but not yet seen. It becomes `SOURCE_REJECTED` once
  the transaction's time bound has passed and the ledger doesn't have it.
- `ACTION_REQUIRED` is reached when Circle has no attestation six hours after the burn, or when what
  the chain shows doesn't match what was quoted. A payment in that can't be split, because the rule is
  paused or unset, stays `DELIVERY_CONFIRMED` and is tried again every minute.
  The receipt says what happened. Funds after the burn are never reported as cancelled.
- CCTP accepts each message once, so a second delivery fails harmlessly and the worker records
  whoever delivered first.

## Schedules

A schedule is a payout the owner set up once: recipient, chain, amount, cadence, start, optional
end and a total limit. Each run has an ID made of the schedule and its UTC due date. A run is
open for three days, or less on a daily schedule. After that it's skipped and never caught up.
On a vault a Stellar account owns, the owner signs every run: `POST /quotes` with the schedule quotes the open run on the
schedule's terms, cash only unless the owner allowed credit, and `POST /payments` claims the run
before it sends, so a run pays once even if two quotes for it exist. If the network refuses the
payment, or the worker later finds its burn expired or failed (`SOURCE_REJECTED`), the run is
released: it stops counting toward the total limit and can be quoted again while it's open. A run
whose burn may still land stays claimed.

On a passkey account's vault, the owner signs once, to add a context rule to the account that names the
scheduler key and the vault policy. The worker then quotes each run on its due date, from cash only,
signs it with the scheduler key and sends it through the fee relay. The policy holds each run to the
recipient, chain, amount, fee and period. The total limit and the end date are the API's to keep.
Cancelling removes the rule.

## Automatic repayment

A passkey account can add a rule of the same kind for `repay`. Once a day the worker repays the least of
the vault's cash, its debt and the owner's cap, signed with the scheduler key alone. Turning it off
removes the rule.
