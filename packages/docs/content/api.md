The Veltrin API is plain JSON over HTTPS at `https://api.veltrin.xyz`. It reads vaults, quotes, receipts, invoices and schedules from Stellar testnet and its own database, and it builds the Stellar transactions an owner signs. It never holds the owner's key, and neither of its own two keys, the fee account's Stellar key and the optional demo payer's testnet Base key, can move a vault's money. A change to a vault needs the owner's signature, from their Stellar wallet or their passkey, or the scheduler key's under a rule the owner's passkey account added.

There's no API key and no sign-in. Reads are open to anyone who knows the address or ID. Writes either build a transaction for the vault's owner to sign, or record something the API checks on chain first, such as a payer's burn on Base.

## Base URL and format

| Setting | Value |
|---|---|
| Base URL | `https://api.veltrin.xyz` |
| Methods | `GET` and `POST`, plus `OPTIONS` for browser preflight. Anything else gets `405` |
| Request body | JSON, sent with `content-type: application/json`, at most 64 KiB |
| Response body | JSON, with `cache-control: no-store`. The CSV and PDF routes send a file instead |
| Amounts | Decimal strings, such as `"2"` or `"0.5525900"`. Stellar amounts carry seven decimals and CCTP amounts six |
| Large integers | Contract results that don't fit a JSON number come back as strings |

Vault addresses in a path are Stellar contract addresses (`C` and 55 more characters), accounts are Stellar accounts (`G` and 55 more), and IDs are lowercase UUIDs. A path that doesn't match any route returns `404` with `{ "error": "not found" }`.

Nothing here is private. Anyone who knows a vault's address, which is public on chain, can list its receipts, invoices and schedules, with their titles, notes, recipients and amounts, from the `/vaults/:vault/...` routes. Only quotes have no list, so you can read one only if you were given its random ID.

## Try it

These read the demo vault, which anyone can look at. See [Getting started](/docs/getting-started) for what it holds.

```sh
API=https://api.veltrin.xyz
VAULT=CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X

curl -s $API/status
curl -s $API/chains
curl -s $API/vaults/$VAULT
curl -s $API/vaults/$VAULT/activity
curl -s $API/receipts/8107f6fe-c8f1-4bcc-a7dd-e2673b9ba1aa
```

A quote is safe to ask for too. It reads the vault and prices the payment, and it never moves money:

```sh
curl -s -X POST $API/quotes -H 'content-type: application/json' -d '{
  "vault": "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X",
  "recipient": "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
  "amount": "2",
  "destination": "arbitrum-sepolia",
  "allowBorrow": true
}'
```

The receipt above is the demo vault's 1 USDC payment to Base Sepolia paid from credit, recorded in [demo/round-trip-c8738cdd856c-CAIETK7V.json](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json).

## Build, sign, relay

The API can't sign for a vault, so every change goes through the same three steps. The runs of a passkey account's schedules and its automatic repayments are the exception: the owner signs a rule once, and Veltrin's worker signs each run after that with its [scheduler key](/docs/security#the-scheduler-key).

1. The API prepares the transaction. It reads the vault as it is now, simulates the call as the owner, and returns the unsigned envelope with its hash and a `validUntil` time.
2. The owner's wallet signs it. Nothing leaves the vault until this happens.
3. The signed envelope goes back to the API, which sends it to Stellar. Owner actions, new vaults and invoice addresses go to `POST /transactions`. A payment goes to `POST /payments`.

The API relays only what it prepared. It keeps the hash of each transaction it built until its signing window closes, and it refuses anything else with `409`: "this transaction wasn't prepared here or has expired. Ask for a new one". It also checks the signature belongs to the signer it prepared for, refuses a fee-bump envelope, and relays each prepared transaction once. That's why the relay can't be used to send someone else's transactions.

| What you sign | Prepared by | Sent with | Signing window |
|---|---|---|---|
| An owner action, such as a deposit or a repayment | `POST /vaults/:vault/transactions` | `POST /transactions` | 5 minutes |
| A new vault | `POST /accounts/:account/vault` | `POST /transactions` | 5 minutes |
| Opening an invoice's address | `POST /invoices` or `POST /invoices/:id/open` | `POST /transactions` | 5 minutes |
| A payment | `POST /quotes/:id/transaction` | `POST /payments` | Until the quote expires, 2 minutes after it was made |
| Confirming or cancelling a schedule | `POST /schedules` or `POST /schedules/:id/cancel` | `POST /schedules/:id/confirm` or `POST /schedules/:id/cancel/confirm` | 10 minutes |

### Owner actions

`POST /vaults/:vault/transactions` returns what the wallet signs:

```json
{
  "label": "Add collateral",
  "signer": "G...",
  "transaction": "<unsigned transaction envelope, base64 XDR>",
  "hash": "<64 hex characters>",
  "validUntil": "<ISO time, 5 minutes on>"
}
```

`POST /accounts/:account/vault` returns the same fields plus `vault`, the address the new vault will have.

A vault whose owner is a smart account, which signs auth entries instead of a transaction, gets `label`, `signer`, `func` and `auth` instead: the vault call as a base64 host function and the account's unsigned auth entries. The same goes for `POST /accounts/:account/vault` when `:account` is a smart account's `C` address, plus `vault`. Sign each entry with the account, such as with its passkey under its first rule, and send `{ "func": "...", "auth": [...] }` to `POST /relay`. Nothing is kept to relay, because the [fee relay](#fee-relay) checks the call again before it sends it.

Send the signed envelope as `{ "transaction": "<signed envelope>" }` to `POST /transactions`. The API waits for the ledger and answers with `label`, `hash`, `ledger`, `result` and `confirmed`. If no ledger has included it yet, or the network never answered, `confirmed` is `false` and `ledger` is `null`, because it may still land until its signing window closes. Look the hash up before you send another. If the network refused it, you get `502` and nothing changed. If it ran and failed, you get `422` with its hash.

### Payments

1. `POST /quotes` prices the payment every way the vault could fund it. The quote is good for 2 minutes.
2. `POST /quotes/:id/transaction` with `{ "plan": "<kind>" }` fixes one plan and returns the one transaction to sign, with `quote`, `plan`, `transaction`, `hash` and `validUntil`.
3. `POST /payments` with `{ "quote": "<id>", "transaction": "<signed envelope>" }` checks it's exactly the transaction that was prepared, signed by the vault's owner, before the quote expired. A plan that borrows has its prices checked again here, because the contract doesn't check them.
4. It answers `202` with `{ "transfer": "<id>", "sent": "sent" }`. `sent` is `"refused"` when the network refused it outright, and `"unconfirmed"` when it may still land, including when the network never answered, each with a `problem`. An unconfirmed payment keeps its quote and its scheduled run until it lands or its time runs out. The worker follows the transfer from there.
5. `GET /receipts/:transfer` shows it move. See [Receipts and activity](/docs/receipts-and-activity).

A vault whose owner is a contract, such as a smart account, signs auth entries instead of a transaction, and only goes through when this server runs the [fee relay](#fee-relay). Step 2 then returns `transaction: null` with `func`, the vault call as a base64 host function, and `auth`, the owner's unsigned auth entries. Step 3 takes `{ "quote": "<id>", "auth": ["<signed entry>", ...] }`. Each entry must be the one prepared, for the same call and nonce, signed by the owner's address, or it's refused with `422` and nothing is sent. The fee relay then sends it from Veltrin's fee account, and the transfer follows that transaction's hash, recorded before it goes out. With the relay off, `POST /quotes` refuses a contract owner with `422`.

The plans a quote can offer are `cash`, `cash_and_credit`, `credit`, `sell` and `sell_and_credit`. [Fund a payment](/docs/fund-a-payment) explains how they're chosen.

### Schedule consent

A schedule isn't a Stellar transaction the vault runs. To confirm or cancel one, the owner signs a transaction that can never land: it has sequence number 0 and one data entry that names what they agreed to. The API checks the signature and throws the transaction away. Each run is still a normal payment the owner signs when it opens. A smart account signs a real rule instead, as [Schedules](#schedules) describes. See [Scheduled payments](/docs/scheduled-payments).

## Rate limits

Each client gets a token bucket for reads, one for writes, and one for the MCP server. A client is the connecting address.

| Requests | Burst | Then |
|---|---|---|
| `POST` | 6 | 12 a minute, one every 5 seconds |
| `GET` | 60 | 120 a minute, two a second |
| `/mcp` | 30 | 60 a minute, one a second |
| `POST /relay` | 4 | 6 a minute, on top of the `POST` allowance |

Past the limit you get `429` with a `retry-after` header in seconds:

```json
{ "error": "too many requests. Try again in 5 seconds" }
```

Wait that long and try again. A vault's position is cached for 5 seconds and readiness for 3, so polling faster than that returns the same reading.

## CORS

Browsers on Veltrin's own web origins may call the API. For those origins it answers with `access-control-allow-origin`, allows `GET, POST, OPTIONS` with the `content-type`, `x-client-name` and `x-client-version` headers, and lets the browser cache the preflight for 600 seconds. Other origins get no CORS headers, so a browser page elsewhere can't read the answers. Calls from a server, a script or `curl` work from anywhere.

`/mcp` is the exception. Assistants call it from anywhere, so it answers every origin.

## MCP server

`POST /mcp` is Veltrin's MCP server, over Streamable HTTP with no sign-in. It speaks JSON-RPC rather than this page's JSON, so its errors come as JSON-RPC errors, not `{ "error": "..." }`. Its tools search these docs and read the same status, vaults, receipts and contracts the routes below return, and none of them can sign or send anything. [AI assistants and MCP](/docs/ai-assistants) lists the tools and how to connect Claude or ChatGPT.

## Errors

Every error has the same shape:

```json
{ "error": "no such quote" }
```

The message is written for a person, so you can show it as it is.

| Status | When | Example message |
|---|---|---|
| `400` | The request is malformed or a field is wrong | `amount must be above zero and at most 1,000,000 USDC` |
| `404` | No such route, vault, quote, invoice or schedule | `no such invoice` |
| `405` | A method other than `GET`, `POST` or `OPTIONS` | `method not allowed` |
| `409` | The request clashes with the current state: expired, already done, or not yet allowed | `the quote has expired. Ask for a new one` |
| `413` | The body is over 64 KiB | `the body is too large` |
| `415` | The body isn't sent as JSON | `send JSON` |
| `422` | The request is well formed but can't be carried out, such as a wrong signature or a failed transaction | `the vault's owner did not sign it` |
| `429` | Too many requests, or the demo payer has spent its allowance | `too many requests. Try again in 5 seconds` |
| `500` | Something broke inside the API | `internal error` |
| `502` | The network or the demo payer refused a transaction, so nothing changed | `the network did not accept it. Nothing changed. Ask for a new transaction and try again` |
| `503` | Stellar's RPC is busy, or the demo payer is unavailable | `Stellar's RPC is busy. Try again in a few seconds` |

The busy-RPC `503` also sets `retry-after: 5`. `GET /health/ready` answers `503` when it isn't ready, but with its readiness reading as the body rather than an `error`.

A few messages you'll meet in practice, as the API returned them in recorded runs:

| Message | Status | Recorded in |
|---|---|---|
| `the vault's owner did not sign it` | 422 | [payments/payment-from-credit.json](/records/payments/payment-from-credit.json) |
| `this quote has already been paid or has expired` | 409 | [payments/payment-from-credit.json](/records/payments/payment-from-credit.json) |
| `the vault's owner hasn't confirmed this schedule` | 409 | [payments/scheduled-run-c8738cdd856c.json](/records/payments/scheduled-run-c8738cdd856c.json) |
| `the run due on 2026-12-25 is already paid or on its way` | 409 | [payments/scheduled-run-c8738cdd856c.json](/records/payments/scheduled-run-c8738cdd856c.json) |

[What happens when something fails](/docs/when-something-fails) covers what to do about each kind of refusal.

## Routes

### Reads

| Route | What it returns |
|---|---|
| `GET /health/live` | `{ "live": true }` while the process is up |
| `GET /version` | `{ "commit", "tree" }`: the commit and tree hashes the running API was built from, or `null` for both when it runs from a checkout rather than a deployed archive |
| `GET /health/ready` | Whether the database and Stellar RPC answer, with the newest ledger and its age, and `chains`: for each EVM chain, whether its RPC answers with a recent block. A chain that's down is reported and doesn't make the API unready. `503` if not ready. `GET /health` is the same |
| `GET /status` | Readiness, the worker's last step as `worker.lastStepAt` and how long ago it said it's running as `worker.checkedInSecondsAgo`, `demoPayer`: whether it's available, its caps per payment and per vault, and what it has left today, and `feePayer`: the fee account behind `POST /relay`, its XLM balance, the fees it paid over the last day and `starter`, its starter XLM limits and what it sent over the last day, or `null` with the relay off |
| `GET /chains` | Every EVM chain: key, name, CCTP domain, chain ID, RPC URL, USDC address, explorer, the token its gas is paid in, `gasFaucet`, where to get some, whether payouts and income are offered, and the evidence file behind each |
| `GET /vaults/:vault` | The vault's position: owner, cash, reserve, debt, credit, what it can pay, health, rule, paused, collateral with prices, money in transit, the price checks, `poolFree`, the USDC the pool has left to lend, `creditLimitedBy`, what holds credit down, and `liquidating`. A price, a value or `health` is `null` while the pool's oracle has no price for it |
| `GET /vaults/:vault/activity` | Up to 50 newest entries: payments through the app as receipts, payouts the owner made outside the app, and calls the vault refused |
| `GET /vaults/:vault/invoices` | Up to 50 of the vault's invoices, each with its status and payments |
| `GET /vaults/:vault/invoices.csv` | The same invoices as a CSV download |
| `GET /vaults/:vault/schedules` | Up to 50 of the vault's schedules, each with its runs and `signedBy`, who signs each one: `owner`, or `veltrin_scheduler` on a passkey account's vault |
| `GET /vaults/:vault/repay-rule` | Automatic repayment: `offered`, whether this server has a scheduler key, and `rule`, the live rule with its `cap` in USDC, `periodSeconds`, `ruleId`, `status` and recent `repayments`, or `null` |
| `GET /accounts/:account/vault` | The vault address of a Stellar account or a smart account, and whether it's deployed. It finds a vault on older code too |
| `GET /accounts/:account/rules` | A passkey smart account's context rules as the chain holds them now: each rule's id, name, what it covers, when it ends, its signers and its policies. A passkey signer shows its credential id and public key, an Ed25519 key its G address. A rule Veltrin's vault policy guards also has `limits`, read from the policy contract: its kind (`repay` or `pay_out`), vault, `cap` in USDC per period, `periodSeconds`, `notBefore`, the scheduler key allowed to call, and `lastPaid`. Other rules have `limits: null` |
| `GET /accounts/:account/birth` | Where to read how a passkey account was born: `hashes`, the transactions Veltrin's fee relay sent to deploy it, oldest first. At most one of them created it. The page reads each from the network and checks the deployer, code, signer and policies there, so the API only points. `404` for an account the relay didn't deploy |
| `GET /accounts/:account/starter` | The testnet XLM Veltrin's fee account sends once to a passkey account made on /start: `amount`, `sent` with its transaction, when it was booked and whether it landed, or `null`, and `blocked`, why asking now would be refused: `off`, `network`, `account` (not made on /start), `day` (the 400 XLM daily cap) or `floor` (the fee account keeps 1,000 XLM for fees), or `null` |
| `GET /quotes/:id` | A quote and its plans |
| `GET /receipts/:id` | A transfer's receipt with both chains' hashes, and `scheduled` if it paid a schedule's run |
| `GET /invoices/:id` | An invoice: amount, address, status and payments |
| `GET /invoices/:id.pdf` | The invoice as a PDF. `409` until the owner opens its address |
| `GET /invoices/:id/checkout` | The two calls a payer's wallet sends to pay it, approve and burn. Pick the chain with `?from=` and its key: `base-sepolia`, `arbitrum-sepolia`, `ethereum-sepolia` or `polygon-amoy`. Base Sepolia is the default. `speed` is `fast` or `standard`, and `landsIn` says in words how long that takes |
| `GET /schedules/:id` | A schedule with its past runs, the run open now, and the next ones due |

An invoice's `status` is one of `not_open`, `open`, `paying`, `partly_paid` and `paid`. Paid means delivered and counted, never only sent. `splitWarning`, on an invoice and on its receipt, says in words why a payment that arrived hasn't been split yet, or is `null`.

### Writes

| Route | Status | What it does |
|---|---|---|
| `POST /quotes` | 201 | Quotes a payment to an address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, priced every way the vault could pay it |
| `POST /quotes/:id/transaction` | 201 | Fixes one plan and builds the transaction for the owner to sign |
| `POST /payments` | 202 | Sends the signed payment, only if it's exactly the one prepared |
| `POST /vaults/:vault/transactions` | 201 | Builds an owner action for the owner to sign |
| `POST /accounts/:account/vault` | 201 | Builds the transaction that creates the account's vault, or for a smart account the call and its auth entries. `409` if it already has one on the current code |
| `POST /accounts/:account/recovery-rule` | 201 | Takes `{ "publicKey": "G..." }` and builds the smart account's call that adds a rule over calls to the account itself, whose one signer is that Ed25519 key, for the passkey to sign. `409` if the account already has a recovery key, unless the body also has `"replace": true`, which adds the new one beside the old one until you remove it |
| `POST /accounts/:account/passkeys` | 201 | Takes a new passkey's `credentialId` and 65-byte `publicKey`, each base64url, and builds the call that gives it a rule of its own on the account, so it signs alone. The recovery key signs the call, under its own rule. `409` if the account has no recovery key or the passkey already signs alone |
| `POST /accounts/:account/passkeys/separate` | 201 | For an account whose passkeys share a rule, builds the next call that separates them, as `next`, for the recovery key to sign. `next` is `null` once each passkey signs alone |
| `POST /accounts/:account/rules/:id/remove` | 201 | Builds the call that removes a passkey's own rule, a recovery key, or a rule the scheduler key signs under, for a passkey that stays to sign. `409` for the only passkey |
| `POST /accounts/:account/starter` | 200 | Sends a passkey account made on /start its 20 testnet XLM, once, and answers like the `GET`. Asking again returns the first transfer. `403` for an account Veltrin's relay didn't deploy, `429` past the day's cap, `503` below the floor or off testnet. Limited like `POST /relay` |
| `POST /vaults/:vault/repay-rule` | 201 | Takes `{ "cap": "5" }`, in USDC a day, and builds the smart account's call that lets the scheduler key repay up to it. Only for a vault a smart account owns. See [Automatic repayment](#automatic-repayment) |
| `POST /vaults/:vault/repay-rule/:id/confirm` | 200 | Takes `{ "ruleId": 1 }` and turns the rule on once the chain shows exactly what was asked for |
| `POST /vaults/:vault/repay-rule/remove` | 201 | Builds the account's call that removes the rule |
| `POST /vaults/:vault/repay-rule/:id/removed` | 200 | Drops the rule once the chain no longer has it |
| `POST /transactions` | 200 | Relays a signed transaction this API prepared and waits for the ledger |
| `POST /relay` | 200 | Veltrin paying network fees on testnet. Sends a contract call or deployment, with auth entries its signers already signed, from Veltrin's fee account. See [Fee relay](#fee-relay) |
| `POST /invoices` | 201 | Saves an invoice and returns it with the transaction that opens its address, as `invoice` and `open` |
| `POST /invoices/:id/open` | 201 | Builds a fresh transaction to open an invoice's address, for an owner who didn't sign the first |
| `POST /invoices/:id/payments` | 202 | Reports a payer's burn on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy. The API reads it on chain first and records nothing on the payer's word |
| `POST /invoices/:id/demo-payment` | 202 | Has the demo payer pay the invoice from Base Sepolia |
| `POST /schedules` | 201 | Saves a schedule and returns it with the consent transaction to sign, or for a vault a smart account owns, the account rule to sign |
| `POST /schedules/:id/confirm` | 200 | Confirms a schedule once the owner signed its consent |
| `POST /schedules/:id/cancel` | 201 | Returns the schedule with a transaction the owner signs to cancel it |
| `POST /schedules/:id/cancel/confirm` | 200 | Cancels the schedule once the owner signed. Paid runs stay paid |

Anyone may call the write routes. A schedule or an invoice someone else creates stays out of the vault's lists until the owner signs for it, so a stranger can't put a payment in front of the owner to sign.

## Request bodies

### POST /quotes

| Field | Required | Meaning |
|---|---|---|
| `vault` | Yes | The paying vault |
| `recipient` | Yes | The EVM address that receives the USDC |
| `amount` | Yes | What the recipient gets at least, in USDC, up to 1,000,000 |
| `destination` | No | `base-sepolia`, `arbitrum-sepolia`, `ethereum-sepolia` or `polygon-amoy`. Defaults to `base-sepolia` |
| `allowBorrow` | No | Whether plans may borrow. Defaults to `false` |
| `objective` | No | `lowest_cost`, `keep_cash`, `no_debt` or `keep_holdings`. Defaults to `lowest_cost` |
| `minHealth` | No | The lowest health a plan may leave. Defaults to `1.25`, and must be above the pool's own minimum of `1.0000100` |
| `keepCash` | No | Cash a plan must leave in the vault. Defaults to `0` |
| `maxDebt` | No | The most debt a plan may leave |
| `schedule` | No | A schedule's ID. The quote then pays that schedule's open run, and the schedule sets the vault, recipient, amount and chain |

The vault's owner must be a Stellar account, or a smart account when this server runs the [fee relay](#fee-relay). [Payments](#payments) shows what each one signs. With the relay off, a vault a contract owns can't be quoted, and the API answers `422`.

### POST /vaults/:vault/transactions

The `action` field picks what to build. Amounts are decimal strings with up to seven decimals and must be above zero.

| `action` | Other fields | What the owner signs |
|---|---|---|
| `deposit` | `asset` (`XLM`), `amount` | Add collateral |
| `withdraw` | `asset` (`XLM`), `amount` | Withdraw collateral |
| `add_cash` | `amount` | Add cash |
| `withdraw_cash` | `amount` | Withdraw cash |
| `repay` | `amount` | Repay debt |
| `release_reserve` | `amount` | Move reserve to cash |
| `set_rule` | `repayBps`, `reserveBps`, `maxRepay` | Set the income rule. The two shares are whole numbers from 0 to 10000 and together at most 10000 |
| `set_paused` | `paused` (`true` or `false`) | Pause or resume the rule |

[Your income rule](/docs/your-income-rule) explains the rule's fields.

### Invoices

`POST /invoices` takes `vault`, `title` (1 to 80 characters), `amount` (a decimal string in USDC, up to 1,000,000) and an optional `dueOn` such as `2027-01-31`.

`POST /invoices/:id/payments` takes `sourceTx`, the payer's burn transaction hash, and an optional `chain`, `base-sepolia` by default. It answers `409` while the source chain hasn't confirmed it and `422` if it failed or doesn't pay this invoice's address.

`POST /invoices/:id/demo-payment` takes no body. The demo payer sends at most 5 USDC a payment and 5 USDC a day to each vault, from a daily budget of 30 USDC. Past those it answers `429` or `422` with what's left. `GET /status` shows the allowance.

### Schedules

`POST /schedules` takes:

| Field | Required | Meaning |
|---|---|---|
| `vault` | Yes | The paying vault |
| `recipient` | Yes | The EVM address each run pays |
| `amount` | Yes | Each run, in USDC |
| `maxTotal` | Yes | The most the schedule may ever pay. It must cover at least one run |
| `everyDays` | Yes | `1`, `7`, `14` or `30` |
| `startsOn` | Yes | The first run's date, today or later, such as `2027-01-05` |
| `endsOn` | No | The last date a run may fall on |
| `allowCredit` | No | Whether a run may borrow or sell. Defaults to `false`, cash only |
| `memo` | Yes | What the payments are for, 1 to 120 characters. Anyone who knows the vault's address can read it |
| `destination` | No | The chain key. Defaults to `base-sepolia` |

`POST /schedules/:id/confirm` and `POST /schedules/:id/cancel/confirm` take `{ "transaction": "<signed envelope>" }`.

When a smart account owns the vault, `POST /schedules` and `POST /schedules/:id/cancel` return `func` and `auth` instead of `transaction`: the account's call that adds the schedule's rule, or removes it, and its unsigned auth entries. Sign each entry with the account's passkey and send both to `POST /relay`. Then `POST /schedules/:id/confirm` takes `{ "ruleId": 1, "hash": "<transaction>" }`, the id the account gave the rule and the transaction that added it. The API reads that transaction from the network and turns the schedule on only if it added this schedule's own rule. The rule's name ends in the last 12 digits of the schedule's id, so no other schedule can use it, and each rule pays for one schedule ever. `POST /schedules/:id/cancel/confirm` takes `{}`, and answers `409` while the account still has the rule. `allowCredit` has to be `false` or left out.

### Automatic repayment

The four `repay-rule` writes work the same way. Ask with `cap`, sign the `func` and `auth` that come back, send them to `POST /relay`, then confirm with the rule's id. To turn it off, ask with `POST /vaults/:vault/repay-rule/remove`, sign, relay, then `POST /vaults/:vault/repay-rule/:id/removed`. The limits are Veltrin's [vault policy](/docs/security#the-vault-policy-is-new-and-not-audited)'s to enforce, a new contract no one outside Veltrin has audited.

### Fee relay

`POST /relay` takes what smart-account-kit's `RelayerClient` sends: `{ "func": "<host function>", "auth": ["<auth entry>", ...] }`, each as base64 XDR, with at most 8 auth entries. Veltrin's fee account is the transaction's source and pays its fee. The entries' signers only authorize the call. A successful reply is `{ "success": true, "data": { "hash": "...", "status": "SUCCESS", "ledger": 6488632 } }`, or `"status": "PENDING"` when no ledger has included it yet or the network never answered, so it may still land.

The relay refuses, with nothing sent:

| Refusal | Status |
|---|---|
| A signed transaction to fee-bump, sent as `{ "xdr": ... }` | `400` |
| A body that isn't base64 XDR, or more than 8 auth entries | `400` |
| An auth entry with source account credentials, which would run on the fee account's own authority, or one signed by the fee account's address | `403` |
| A call with no auth entries, or one the account it acts for didn't sign: a vault's owner, or the smart account itself | `403` |
| A call that changes nothing on the ledger. It's refused before it counts against a vault's hourly limit | `403` |
| Anything but a contract call or a deployment from uploaded code | `403` |
| A call into a contract that doesn't run Veltrin's vault code or the smart account code it supports, or a deployment of any other code | `403` |
| A USDC call other than a smart account's `transfer` into its own vault, which is how a passkey account adds cash | `403` |
| A smart account call other than a change to its rules, signers or policies, such as `execute` or `upgrade` | `403` |
| A vault deployed at any address or with any config other than the one Veltrin deploys it with | `403` |
| A smart account deployed any way but the one /start uses: smart-account-kit's deployer, one passkey as the only signer, no policies, at the address that passkey's credential id derives | `403` |
| A `borrow`, `borrow_and_pay_out` or `sell_and_pay_out` sent here instead of through a quote, which checks prices first | `403` |
| A call into an address with no contract | `404` |
| A transaction the network would refuse in simulation. The error is the network's own | `422` |
| A call into a vault wired to a pool, token, messenger, router or invoice code Veltrin doesn't use | `422` |
| A fee above 1 XLM for one transaction | `422` |
| More than 100 XLM in fees over the last 24 hours, more than 300 transactions in the last hour, or more than 30 in the last hour for one contract. A smart account's deployment counts against the account it creates | `429` |
| A fourth new smart account from one connection in 24 hours. A deployment that fails doesn't count | `429` |

Each fee is booked at the most it can cost before the transaction is sent, then settled at what the ledger charged, so the caps hold across requests and restarts. A transaction the network refused is unbooked. One it never answered for keeps its booking until its time bound passes, then the relay looks up what became of it.

`GET /relay/new-account` answers `{ "sponsored": true, "reason": null }`, or why Veltrin wouldn't pay for a new account right now, so a page can ask before it opens a passkey prompt. One that landed and failed keeps what it was charged, and the reply is `422` with its hash. The relay sends one transaction at a time.

The smart account code is OpenZeppelin's stellar-accounts v0.8.0, wasm `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1`, as smart-account-kit 0.11.1 deploys it. Neither the kit nor this relay has been audited.

### Starter XLM

`POST /accounts/:account/starter` sends 20 testnet XLM from the fee account to a passkey account, once. It sends only to an account whose deployment the relay booked and whose code is the smart account code above. The send is booked under the account's address before its transaction is built, so a retry or a second tab gets the first transfer back. A transfer the network may have accepted stays booked until the chain shows it landed, failed or can no longer land, and only a failed or expired one lets the account ask again. The bookings cap the day at 400 XLM, and the fee account's balance, less every send not yet landed, must stay at 1,000 XLM or more. It refuses on any network but testnet, and it never calls Friendbot. The transfer goes through the relay's queue, so it never shares a sequence number with a relayed transaction.

## Response examples

### A quote's plans

This is one plan from a real quote for a 2 USDC payment from the earlier demo vault to Arbitrum Sepolia. The owner chose it, and 2.000000 USDC arrived. The full quote, with all five plans, is in [payments/three-plans-c8738cdd856c.json](/records/payments/three-plans-c8738cdd856c.json).

```json
{
  "kind": "sell_and_credit",
  "feasible": true,
  "reasons": [],
  "sold": {
    "asset": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    "symbol": "XLM",
    "amount": "2.7861409",
    "expected": "1.0498779",
    "minimum": "1.0394830"
  },
  "borrowed": "1.0394830",
  "cashUsed": "0.0000000",
  "cashAfter": "6.0103949",
  "debtBefore": "4.0001321",
  "debtAfter": "5.0396152",
  "healthBefore": "46.6100448",
  "healthAfter": "36.9443476",
  "borrowRateYearly": "0.0040841",
  "estimatedDailyInterest": "0.0000117",
  "saleCost": "-0.7445703",
  "collateralBefore": "1990.0000000",
  "collateralAfter": "1987.2138591",
  "signatures": 1
}
```

Around the plans, a quote carries its `id`, `validUntil`, `recipientGetsAtLeast`, the `burn` and `maxFee` the vault sends to Circle, the `recommended` plan, the `constraints` it was priced under, the `prices` checks, and `measuredDeliverySeconds` for past payouts to that chain. A plan that can't be used has `feasible: false` and says why in `reasons`, such as `"cash covers it alone"`.

### An activity entry

This is how `GET /vaults/:vault/activity` listed a 1 USDC payout to Base Sepolia that the owner signed outside the app, recorded in [activity/outside-app-c8738cdd856c.json](/records/activity/outside-app-c8738cdd856c.json). A payment's entry is its receipt, as `GET /receipts/:id` returns it, with `kind`, `createdAt` and `invoice` added. The timeline is cut to its first and last steps here.

```json
{
  "kind": "transfer",
  "id": "21bacc5e-2571-41c5-9d3f-35e105313d9a",
  "direction": "out",
  "madeOutsideApp": true,
  "chain": { "key": "base-sepolia", "name": "Base Sepolia" },
  "speed": "standard",
  "state": "RECONCILED",
  "funds": "delivered",
  "problem": null,
  "recipient": "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
  "sent": "1.052733",
  "delivered": "1.000000",
  "fee": "0.052733",
  "transactions": {
    "burn": {
      "chain": "Stellar testnet",
      "hash": "d89e465fa8028ec97cdbd6f53cd915abd9181ceeac7774a2d1af1516165c9d46",
      "url": "https://stellar.expert/explorer/testnet/tx/d89e465fa8028ec97cdbd6f53cd915abd9181ceeac7774a2d1af1516165c9d46"
    },
    "mint": {
      "chain": "Base Sepolia",
      "hash": "0x4431da93118a2235614b37d2e78ba74ac7395a3a5c68f60e9c37cb523b8531d6",
      "url": "https://sepolia.basescan.org/tx/0x4431da93118a2235614b37d2e78ba74ac7395a3a5c68f60e9c37cb523b8531d6"
    },
    "allocation": null
  },
  "allocation": null,
  "paymentsInAllocation": 1,
  "timeline": [
    { "state": "SOURCE_SUBMITTING", "at": "2026-12-25T11:05:54.000Z" },
    { "state": "RECONCILED", "at": "2026-12-25T11:06:05.515Z" }
  ],
  "createdAt": "2026-12-25T11:05:54.000Z",
  "invoice": null
}
```

The code that serves receipts now also adds `followedAt`, the time the worker found a payout made outside the app. A receipt shows a `mint` only once it's delivered and an `allocation` only once the owner's rule has divided an income. Nothing is claimed before it's on chain.

A call the vault refused shows up in the same list with `kind: "refusal"`:

```json
{
  "kind": "refusal",
  "id": "2f7993f523e4f398e4aca6e18a273b6f5c2a49594641dfb43a86ac83af519a07",
  "madeOutsideApp": true,
  "createdAt": "2026-12-25T11:05:59.000Z",
  "call": "withdraw_cash",
  "signer": "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF",
  "byOwner": false,
  "result": "invokeHostFunctionTrapped",
  "transaction": {
    "chain": "Stellar testnet",
    "hash": "2f7993f523e4f398e4aca6e18a273b6f5c2a49594641dfb43a86ac83af519a07",
    "url": "https://stellar.expert/explorer/testnet/tx/2f7993f523e4f398e4aca6e18a273b6f5c2a49594641dfb43a86ac83af519a07"
  }
}
```

That was a stranger trying to take the vault's cash. The [contracts](/docs/contracts#who-may-call-what) page lists who may call each function, and [Evidence](/docs/evidence) has the run that sent it.
