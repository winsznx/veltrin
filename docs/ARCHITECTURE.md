# Architecture

Veltrin has two contracts on Stellar, a settlement worker, an API and a web app. The contracts
hold the money and enforce the owner's rule. The worker and the API move nothing on their own:
the owner signs every payout, and any account can finish a transfer the worker leaves halfway.

```
           owner's wallet (Varial, formerly Freighter)
                 │ signs
                 ▼
 web app ──► API ──► Stellar RPC ──► vault ──► Blend pool, Soroswap, CCTP TokenMessengerMinter
              │                        ▲
              ▼                        │ allocate (anyone)
           Postgres ◄── worker ────────┤
                          │            │
                          ├─► Circle Iris (attestations)
                          └─► EVM chain: MessageTransmitterV2.receiveMessage
                                         CctpForwarder.mint_and_forward on Stellar
```

## The pieces

- `contracts/stellar/vault`: one per owner. It holds XLM collateral and USDC cash, borrows from a
  Blend v2.1 pool, sells through Soroswap, burns through CCTP, and divides income by the owner's
  rule. `config` names every contract it calls. They're fixed at deploy, so no caller can swap in
  another pool, router or messenger. Its address comes from the owner's account and a salt, which
  changed with each vault code and with the move to the v2.1 pool ("veltrin vault 1" to "5"), so `GET /accounts/:account/vault` looks
  at every salt and returns the newest vault deployed.
- `contracts/stellar/collection`: one per invoice, deployed by the vault with `open_collection`.
  It has a single function, `sweep`, which only its vault can call, and which moves everything it
  holds to the vault.
- `apps/api`: quotes, builds the exact transaction for a quote, checks the owner's signature and
  relays it, serves receipts, invoices with their PDF and CSV, schedules and the chain registry.
  It never holds the owner's key. It holds two of its own: the fee account's Stellar key, which
  pays network fees through the fee relay and sends each new passkey account its starter XLM, and
  the optional demo payer, a testnet Base key that pays checkout invoices.
- `apps/worker`: takes up to four transfers at once from Postgres, each under its own lease, and
  follows each one through the states below a step at a time, so one slow mint doesn't hold up the
  others. Its own mints on one EVM chain go out one at a time. Every minute, beside that, it sweeps
  invoice addresses that hold at least 0.10 USDC no transfer is following, such as a straight USDC
  transfer. It
  saves each sweep before sending it and, once it lands, records what it moved, so the invoice
  counts that payment and reads as paid.
- `packages/chains/src/registry.ts`: the EVM chains, each with its CCTP domain, contracts and the
  evidence file proving each direction. The planner, the pay screen, checkout, receipts and the
  landing's hub read only from here, so a chain without proof isn't offered.

## A payout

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
payer (EVM)          Circle           Stellar                         vault
  │ depositForBurn to the invoice's collection, with Circle's forward hook
  │──────────────────►│ attestation    │                               │
  │                   │──────────────► CctpForwarder.mint_and_forward ─► collection holds USDC
  │                   │      (Circle's forwarder or the worker, whoever is first)
  │                   │                │ allocate(collection), any account
  │                   │                │──────────────────────────────►│ sweep, then repay, reserve, pay the owner
```

`allocate` applies the rule the owner set: a share in basis points repays Blend debt up to a cap
per invoice, a share tops up the reserve, and the rest goes to the owner's Stellar account. If
that transfer fails, for example because the owner removed their USDC trustline, the rest stays
in the vault as cash and the event says so. Any account can call it, because the split is fixed
by the vault and the money can only go to the vault, its debt or its owner.

## The transfer state machine

`packages/domain/src/transfer.ts` is the only place a transfer's state changes.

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

- The worker writes a transaction's hash before it sends it. After a crash it looks the hash up
  and carries on, so it never sends a second burn, mint or allocation.
- `SOURCE_UNKNOWN` means the burn was signed but not yet seen. It becomes `SOURCE_REJECTED` once
  the transaction's time bound has passed and the ledger doesn't have it.
- `ACTION_REQUIRED` is reached when Circle has no attestation six hours after the burn, when the
  rule can't be applied for a day, or when what the chain shows doesn't match what was quoted.
  The receipt says what happened. Funds after the burn are never reported as cancelled.
- CCTP accepts each message once, so a second delivery fails harmlessly and the worker records
  whoever delivered first.

## Schedules

A schedule is a payout the owner set up once: recipient, chain, amount, cadence, start, optional
end and a total limit. Each run has an ID made of the schedule and its UTC due date. A run is
open for three days, or less on a daily schedule. After that it's skipped and never caught up.
The owner still signs every run: `POST /quotes` with the schedule quotes the open run on the
schedule's terms, cash only unless the owner allowed credit, and `POST /payments` claims the run
before it sends, so a run pays once even if two quotes for it exist. If the network refuses the
payment, or the worker later finds its burn expired or failed (`SOURCE_REJECTED`), the run is
released: it stops counting toward the total limit and can be quoted again while it's open. A run
whose burn may still land stays claimed.
