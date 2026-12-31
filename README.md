# Veltrin

vel: and/or · trinus: threefold<br>
Pay with cash or credit. Every payment back splits three ways.

[![ci](https://github.com/winsznx/veltrin/actions/workflows/ci.yml/badge.svg)](https://github.com/winsznx/veltrin/actions/workflows/ci.yml)

I'm paid in stablecoins on one chain and asked to pay on another, and the only fast way to cover a bill has been selling something I wanted to keep. Veltrin lets me pay from credit against what I hold, and lets my next payment clear the debt.

Veltrin is for freelancers and small studios who hold XLM, get paid in USDC, and owe someone USDC before their own client pays. Say a designer holds 2,000 XLM. A client owes them 2 USDC on Base, and a contractor needs 1 USDC on Base today. Selling XLM pays the contractor and gives up the XLM. Waiting makes the contractor wait too.

With Veltrin the designer pays now from credit against the XLM, and the client's payment pays the credit back. That's what the demo vault did on 29 Dec 2026, in testnet amounts. It borrowed 1.05 USDC against 2,000 XLM and paid 1.00 on Base. A 2.00 USDC invoice paid from Base then landed, and the vault's rule put 1.00 toward the debt, 0.40 in reserve and 0.60 in the owner's account, with no signature from the owner. Veltrin's own test keys played the client and the contractor.

What it does: a vault you own on Stellar pays anyone in USDC on Base, Arbitrum, Ethereum or Polygon from cash, a sale or credit, and splits each payment that comes back by a rule you set.

Why Stellar: borrowing from Blend and burning USDC through Circle's CCTP happen in one contract call. If the burn fails, the loan never happened. The vault holds its own loan and collateral, has no admin and can't be upgraded.

- Try it in a minute: open [veltrin.xyz/demo](https://veltrin.xyz/demo), read-only, with no wallet. Or make your own with Face ID at [veltrin.xyz/start](https://veltrin.xyz/start).
- Check it with no network: `pnpm --filter @veltrin/domain test` runs 67 tests of the payment planner, position maths and price checks from a bare clone, with nothing installed but Node 22.18 or newer and pnpm.
- When it was written: all code here was written from 20 Dec 2026, inside the event. The first commit is `eca6b2b`, at 11:52 UTC that day.

It runs on testnets only. [What's unfinished or mocked](#whats-unfinished-or-mocked) has the rest.

Measured on testnet: payouts mint on Base and Arbitrum Sepolia 7 to 13 seconds after the burn on Stellar when Circle's forwarder delivers them, income is split by the rule 17 seconds after its transfer is recorded, and 5 crash and race runs paid nothing twice. [Run records](#run-records) has every run.

## Ask the live API

No key needed:

```sh
API=https://api.veltrin.xyz
curl -s $API/health/ready
curl -s -X POST $API/quotes -H 'content-type: application/json' -d '{
  "vault": "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X",
  "recipient": "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
  "amount": "2",
  "destination": "arbitrum-sepolia",
  "allowBorrow": true
}'
curl -s $API/receipts/8107f6fe-c8f1-4bcc-a7dd-e2673b9ba1aa
```

The quote prices one 2 USDC payment to Arbitrum every way the vault could pay it: from cash, by selling XLM, by borrowing, or a mix. Each plan shows what it sells and borrows, the debt and health before and after, and why it can't be used if it can't. `prices` gives, for each asset, `poolAgeSeconds`, the age of the pool's own price, and one RedStone feed with its `ageSeconds`, whether it's `fresh`, and `gapBps`, its distance from the pool's price in basis points. There's no Reflector entry, since Reflector is the pool's own oracle. The receipt is the demo vault's 1 USDC payment to Base, paid from credit: the burn and mint hashes, what was sent, what arrived and Circle's fee.

Quotes never move money. Paying needs the vault owner's signature, in their own wallet or with their passkey.

To see which commit the live API runs, `curl -s $API/version` gives the commit and tree it was built from. The deploy ships a `git archive` of that commit, which writes both hashes into `apps/api/build-commit.txt`. In a clone, `git rev-parse <commit>^{tree}` prints the same tree.

## What it does

The owner deploys a vault on Stellar, a Soroban contract that holds its own Blend position.

- Pay out. The owner picks a plan and signs one transaction. The vault sells XLM on Soroswap, borrows USDC from Blend, or both, and burns the USDC through Circle CCTP in the same invocation. If any step fails, nothing is sold, borrowed or sent. Circle mints it on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy.
- Get paid. Each invoice has its own collection address on Stellar. A payer sends USDC from Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, from any wallet. Once Circle signs the burn, Veltrin's worker mints the USDC on Stellar, where Circle's forwarding service doesn't deliver. Anyone can then call `allocate`, which applies the owner's rule: repay the debt, keep a reserve, send the rest to the owner. The rule is set in basis points, with a cap on how much one invoice may repay.
- Passkeys. An owner can start with a passkey instead of a wallet. `/start` makes a smart account the passkey signs for, its vault and a recovery key, Veltrin's fee relay pays the network fees, and Veltrin's fee account sends the new account 20 testnet XLM once, enough to deposit, borrow and pay without a wallet. On such a vault the owner can let Veltrin's scheduler key repay the debt from cash once a day, up to a cap they set, and pay a schedule without signing each run.
- Invoices and schedules. Invoices export as PDF and CSV. A schedule pays the same recipient every 1, 7, 14 or 30 days, up to a total limit, from the same quote and receipt path. A schedule only runs after the owner signs its terms. On a wallet's vault each run then waits for the owner's signature, and on a passkey account's vault Veltrin's scheduler key pays it.

Only chains with a committed proof are offered. [`packages/chains/src/registry.ts`](packages/chains/src/registry.ts) names each chain's proof file, and the planner, the pay screen, checkout, receipts and the landing all read from it.

| Chain | Payouts | Income |
|---|---|---|
| Base Sepolia | [proof](evidence/gate-zero/G0.3.json) | [proof](evidence/gate-zero/G0.4-fast.json) |
| Arbitrum Sepolia | [proof](evidence/chains/arbitrum-sepolia-payout.json) | [proof](evidence/chains/arbitrum-sepolia-income.json) |
| Ethereum Sepolia | [proof](evidence/chains/ethereum-sepolia-payout.json) | [proof](evidence/chains/ethereum-sepolia-income-c8738cdd856c.json) |
| Polygon PoS Amoy | [proof](evidence/chains/polygon-amoy-payout-c8738cdd856c.json) | [proof](evidence/chains/polygon-amoy-income-c8738cdd856c.json) |

## How to run

One command starts Postgres and the API on `localhost:4000`, reading Stellar testnet, with no `.env`
and no keys. It needs only Docker:

```sh
docker compose up -d --wait
```

`curl localhost:4000/health/ready` answers once it's up. [The web app](#the-web-app) runs against it
after `pnpm install --frozen-lockfile`, with `VITE_API_URL=http://localhost:4000 pnpm --filter web dev`.

### Build and test

Building the contracts and running every test needs Node 22 (22.18 or newer), pnpm 10, Docker, and any
Stellar CLI 30.x release. `rust-toolchain.toml` selects the Rust version. `pnpm build:contracts`
stops with one line if the CLI isn't a 30.x release.

```sh
pnpm install --frozen-lockfile
pnpm build:contracts
docker compose --profile test up -d --wait test-db
pnpm verify
```

`pnpm build:contracts` comes before the tests because the vault's tests load the built wasm, so
`cargo test` on its own fails until it has run. Beside its stand-ins, the vault also runs against
the code Blend's v2.1 factory, backstop, pool and Comet pool, Blend's testnet mock oracle and
Circle's messenger and transmitter run on testnet: `pnpm test:contracts` fetches each by its pinned
wasm hash with `stellar contract fetch` into `target/testnet-wasm` and checks the hash before the
tests use it. None of that code is kept in this repository. `pnpm verify` runs every test against `test-db`,
a throwaway Postgres on port 5472 that keeps nothing on disk. Set `TEST_DATABASE_URL` to point the tests somewhere else. They never read
`DATABASE_URL`, so they can't touch the stack's own database. The worker spends testnet
gas, so it stays off until you put funded keys in `.env` and run
`docker compose --profile worker up -d`.

None of this needs a `.env`. `READ_ACCOUNT` is the funded testnet account the API simulates its reads from, and it never signs with it. Compose defaults it to the demo vault's owner, so set it only to use your own. A local stack starts with an empty database, so it has no receipts until it settles a payment. The receipt above is on the live API.

Three checks need no keys:

```sh
pnpm check:wasm      # builds the contracts and checks the live vault and the vault policy run exactly that code
pnpm check:sources   # reads every third-party address below, and the code Circle's and the verifiers' contracts run
pnpm --filter @veltrin/web build && pnpm check:widths   # every page at six phone widths, in Chrome
```

`pnpm check:wasm` and the deploy scripts want Stellar CLI 30.0.1 exactly, and stop with one line
otherwise. Each wasm records what built it in its metadata: `rsver` 1.94.1 from `rust-toolchain.toml`,
`rssdkver` 30.0.0 from the workspace's `soroban-sdk = "=30.0.0"`, and `cliver` 30.0.1 from
`stellar contract build`. Any other release of the three builds different bytes, so its hashes can't
match the code on chain, and bumping one would mean deploying new contracts. Install that CLI with
`cargo install --locked stellar-cli@30.0.1`, or take the binary for your platform from the
[v30.0.1 release](https://github.com/stellar/stellar-cli/releases/tag/v30.0.1) and put it ahead of any
other `stellar` on your `PATH`. CI installs 30.0.1, checked against its published hash, and runs `pnpm check:wasm`, `pnpm check:sources` and
a vulnerability scan on every push to main and every pull request.

`pnpm check:widths` loads every page of the built app at 320, 360, 375, 390, 414 and 430 px, the
app's pages both watching the demo vault and signed in with a passkey, and fails if any page is wider
than the screen, naming the elements that reach past it. At 390 px, with a 34 px home indicator inset,
it also fails if an app page's tab bar leaves the screen's bottom edge, lets its tabs reach into the
inset, lets the page show through it, or still covers the page's last line once scrolled to the end.
The API answers from responses recorded from the live API in `scripts/phone-widths/fixtures.json`,
so it needs no network beyond the font, and CI runs it on every push to main and every pull request.
`pnpm record:widths` records them again when a page asks for something new. A second pass at 320 px holds every API answer back
and measures what each page shows while it loads.

The web build draws one share image a page with Chrome, Chromium or Edge, found in its usual place on
macOS, Linux or Windows. Set `CHROME_PATH` to use another. With none it still builds, says so in one line,
and gives those pages the site's own image. `pnpm check:widths` can't run without one.

`.nvmrc` and `engines` in `package.json` pin Node 22, which CI and the Docker image run too. The deployed
site is static files: `pnpm --filter @veltrin/web output` writes them for `vercel deploy --prebuilt`, so
Vercel runs no Node, and the one that counts is the one that built them. That script says so if it isn't 22.

## The web app

```sh
VITE_API_URL=http://localhost:4000 pnpm --filter web dev
```

The API only answers browsers from the origins in `WEB_ORIGINS`, a comma separated list that
defaults to `http://localhost:5173`. Invoice PDFs link to `APP_URL`, which a local stack can leave unset.
[`.env.example`](.env.example) lists every variable. `VITE_DEMO_VAULT` picks the vault that Open the demo watches.
`VITE_REPO_PUBLIC=true` turns on the links to this repository. Until then the site links to none
and serves the evidence files itself, at `/records/`, as `dev` and `preview` do from `evidence/`.
The app works read-only with no wallet. The owner signs each vault change in Varial (formerly
Freighter) or another Stellar wallet: the app builds the transaction through the API, the wallet
signs it, and the API checks the signer before it sends it.

LOBSTR and xBull aren't in the wallet list. LOBSTR's extension package, `@lobstrco/signer-extension-api`, is
GPL-3.0. xBull's, `@creit.tech/xbull-wallet-connect`, states no licence on npm, and
[its repository](https://github.com/Creit-Tech/xbull-wallet-connect) is AGPL-3.0. Veltrin's web app is
Apache-2.0, so the app doesn't load Stellar Wallets Kit's modules for either and the install leaves both
packages out. Passkeys and 12 other wallets cover signing, and every package in the web build is MIT,
Apache-2.0 or ISC.

Or the owner signs with a passkey. `/start` makes the passkey and a smart account through
Stellar's smart-account-kit, creates the vault and adds a recovery key, an Ed25519 key made in the
browser and shown once. `/recover` signs in with any passkey on the account, or uses the recovery
key to add a passkey made on a new device. Each passkey gets a rule of its own on the account, because
a rule with no policy needs every one of its signers, so any passkey signs alone and the ones the owner
still has keep working. Settings removes a lost passkey and replaces or removes the recovery key.
Accounts recovered on 29 Dec 2026 had two passkeys on one rule, which locked both out, and pasting the
recovery key at `/recover` separates them. For each change the API builds the call
and its auth entries, the passkey signs them in the browser, and the API's fee relay, `POST
/relay`, sends them and pays the fee. As soon as the account exists, `/start` asks
`POST /accounts/:account/starter` for its 20 testnet XLM, and `/app/fund` shows the transfer, or why
none was sent and the address to fund the account from any wallet. Every passkey prompt opens straight from the tap that asked
for it, since Safari may refuse a WebAuthn request that starts after an awaited fetch. `/app/rules` sets, confirms and
turns off automatic repayment's daily cap, and shows the account's rules as the chain holds them.

Veltrin runs that relay itself, with its own fee account. Launchtube, which used to pay Soroban fees
for apps, is archived in favour of OpenZeppelin's Relayer with Channels. What Veltrin's relay will pay
for depends on Veltrin's own records: whether a borrow came through a quote, whether an account was
made the way `/start` makes it, booked under its address so the app can check its birth, and how many
accounts one connection has made today. Those checks run in the API before the fee account signs
anything, and a stack started from this repository needs only a testnet key it funds itself, with no
outside account. It sends one transaction at a time from that one account, so its sequence number
never clashes. That's enough at testnet volume. Channels' parallel accounts would matter once it
isn't, and the same checks could sit in front of them.

Public pages: `/` (the landing), `/start`, `/recover`, `/connect`, `/checkout/:id` for someone paying an
invoice, `/receipt/:id`, `/security`, `/about`, `/docs`, `/status`, `/limits` and `/sources`, the official
sources table below. `/demo` opens
the funded demo vault read-only.

The docs are Markdown in [`packages/docs/content/`](packages/docs/content), in the order
[`packages/docs/src/manifest.ts`](packages/docs/src/manifest.ts) gives them. The build parses them
once and prerenders the landing, the docs and the info pages to HTML, each with its own title,
description, share image and JSON-LD, so each one reads with JavaScript off. `/demo`, `/start`,
`/recover` and `/connect` depend on the visitor's browser, so they get their own head and the app draws
the rest. It also writes each docs page as Markdown at
`/docs/<slug>.md`, an index at `/llms.txt`, every page in one file at `/llms-full.txt`, and
`sitemap.xml` and `robots.txt` from the same route list. The API serves the same docs to assistants
over MCP at `https://api.veltrin.xyz/mcp` (Streamable HTTP, read only, no sign-in) with six tools:
`search`, `fetch`, `get_status`, `get_vault`, `get_receipt` and `list_contracts`. The
[AI assistants page](https://veltrin.xyz/docs/ai-assistants) shows how to add it to Claude or ChatGPT.

The app, under `/app`: Home, `vault/new`, `fund`, `pay/new`, `pay/scheduled` and `pay/:id`,
`receive`, `invoices/new` and `invoices/:id`, `credit`, `rules`, `activity` and `activity/:id`, and
`settings`.

The demo payer is the API's testnet Base key. It pays checkout invoices, at most 5 USDC a payment
and 30 USDC a day. It is off unless `DEMO_PAYER_SECRET` is set. `compose.yaml` sets it to the
worker's own `BASE_SECRET`, so a demo payment and a mint the worker relays itself can collide on
that account's nonce, and then one of them fails.

## Run records

What ran on testnet, with a link to each run's evidence file. The newest vault comes first.

### The demo vault

The demo vault is `CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X`. It runs vault code `c8738cdd`, which is what this tree builds on a Mac with Apple silicon, on the Blend pool that Blend's official v2.1 factory deployed and Blend's official testnet backstop backs ([deploy record](evidence/deploy/vault-c8738cdd856c-CAIETK7V.json)). These runs used it, or a fresh vault on the same pool, from 28 to 30 Dec 2026.

| Run | Result | Evidence |
|---|---|---|
| The vault holds its Blend position | It pledged 2,000 XLM, borrowed 10 USDC and repaid 4, and the pool records the collateral and debt in the vault's name, none in the owner's | [run](evidence/gate-zero/G0.2.json) |
| A failed burn rolls back the borrow | A 2 USDC borrow and burn with a fee limit equal to the amount, which Circle's messenger refuses after the borrow has run, failed on chain and left the debt and cash exactly as they were. The retry borrowed 2 USDC and burned it in one transaction | [run](evidence/gate-zero/G0.6.json) |
| On the official v2.1 pool, income split by the rule | Through the deployed API, the owner set the rule to 50% repay and 20% reserve with a 50 USDC cap ([`a07585f8`](https://stellar.expert/explorer/testnet/tx/a07585f83acad3ee4c1a4c6e76f4fc540ce6a9896c0f3ad7fddeb6592ea89385)), then paid 1 USDC to Base from credit ([`ab2e9ea2`](https://stellar.expert/explorer/testnet/tx/ab2e9ea21fe0a07f6140b1cb45d3c5027edfa9fdf972d2bdd4e633d39cca65cf)), and debt went from 8.5528 to 9.6054. The payout went to the demo payer's own Base address, which then paid the invoice, to keep the demo funded. A 2 USDC invoice the demo payer paid from Base arrived as 2.000262, and the production worker's `allocate` split it 1.000131 repaid, 0.4000524 reserved and 0.6000786 to the owner ([`14108f46`](https://stellar.expert/explorer/testnet/tx/14108f46aa4dc59a59671263ffd73c8c6f0e89c3b42a8e99d159c5c30bcb2466)). Debt fell to 8.6053 with no signature from the owner | [run](evidence/demo/round-trip-c8738cdd856c-CAIETK7V.json) |
| 0.5 USDC to Base from credit, through the API and worker | Borrowed 0.55267 USDC and burned it in one transaction, and 0.500000 arrived. Debt went from 8.0000056 to 8.5526756, as reviewed, and a stranger's signature and a second payment of the quote were refused | [run](evidence/payments/payment-from-credit.json) |
| A smart account's scheduler pays out on its own | The scheduler key alone paid 1 USDC to Base twice, a period apart. The policy refused six other calls, and the next payment after the owner removed the rule | [run](evidence/policy/vault-policy-674f0e440032.json) |
| A smart account's scheduler repays on its own | The scheduler key alone repaid 0.3 USDC, and the policy refused a repayment over the cap, another function, an early one and, after the rule was removed, the next | [run](evidence/policy/vault-policy-repay-674f0e440032.json) |
| Automatic repayment through the deployed API and worker | The owner set a 0.3 USDC daily cap, the worker repaid 0.3 USDC with no signature from the owner, and the owner revoked the rule | [run](evidence/policy/automatic-repayment-674f0e440032.json) |
| A smart account's weekly payout schedule through the deployed API and worker | The owner signed the schedule's rule once, the worker paid its first run with no signature from the owner, and 1.000000 arrived on Base. The owner cancelled it | [run](evidence/policy/scheduled-payout-rule-674f0e440032.json) |
| A payout Circle's forwarder left for two minutes | A 1 USDC payout to Arbitrum Sepolia asked the forwarder with no fee allowed. The deployed worker waited 120.9 seconds, minted it itself ([`0x679c62`](https://sepolia.arbiscan.io/tx/0x679c62e95b9dd9c26bba58ae79b1374aa1e1f61eca8349aa4a32cca96f01e24d)), and 1.000000 arrived | [run](evidence/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json) |
| A passkey account with nothing but Veltrin's starter XLM, on veltrin.xyz | A passkey made its account on `/start` ([`f3c3f3aa`](https://stellar.expert/explorer/testnet/tx/f3c3f3aaa40474abd571fc816cb483f766e81354044ec375e30270bdc455dee4)) and Veltrin's fee account sent it 20 testnet XLM ([`01a91d3c`](https://stellar.expert/explorer/testnet/tx/01a91d3c98271eccd9ec585224901e0b75af75d70e7d51642d3cd8932d994fce)). With its session cleared, the passkey signed in again on `/recover`, which checked its signature against the account's signer and the account's deployment against how `/start` makes one. It pledged that XLM ([`fdcb27e2`](https://stellar.expert/explorer/testnet/tx/fdcb27e22f2e8aa36cbc39f0553bf3cea15bd34c3fedcf058b56f8f61d0beef2)), paid 1 USDC to Base from credit ([`e513f8b1`](https://stellar.expert/explorer/testnet/tx/e513f8b19df870a7f931d923b3e1524d128e5b31f841166dad960e9a19560624)) and 1.000000 arrived ([`0x54cea2`](https://sepolia.basescan.org/tx/0x54cea2adce7af48a837b1692210d846a431ec6d69d27f08ba7633d991f9bb62c)), then added a 0.5 USDC invoice's income as cash ([`7ae6cbcd`](https://stellar.expert/explorer/testnet/tx/7ae6cbcd95c6a2a140be1b93dd90a8b0e4a534cfef6d990d79b94e58d9959cdc)). The scheduler key alone repaid the 0.3 USDC daily cap ([`3584192b`](https://stellar.expert/explorer/testnet/tx/3584192bb1594fe9d70eeaa2a9f030001065ee57bcd9b826f7aaa1a744e2d649)), and the passkey turned it off. Then a second device used the recovery key to add a passkey of its own ([`08930958`](https://stellar.expert/explorer/testnet/tx/089309583ba98ea5443c686f118c54d1e8d5fa890d23df4c63b07495c4caab4d)), and that passkey alone paid 0.1 USDC from the vault's cash ([`2ed63c2b`](https://stellar.expert/explorer/testnet/tx/2ed63c2b4cc0e469661d1e63ecc3e30344ca4cd08d0e060ed97ca24c9e14552e)), after which the first passkey removed it ([`3cca49d5`](https://stellar.expert/explorer/testnet/tx/3cca49d59d5b2e8ff86d6b1afde3dd47e9ddcd8ca217f4858a7e6cbeee2bc728)). The passkeys are held by Chrome's virtual authenticator, so this run has no phone in it. The fee relay paid every fee | [run](evidence/passkeys/passkey-starter-c8738cdd856c.json), [every hash](evidence/README.md#the-passkey-starter-run) |
| A passkey account that pays from credit and is repaid by its own rule, on veltrin.xyz | A new passkey account with only the starter's 20 XLM pledged it and set a rule of half to debt, a fifth to reserve and the rest to its wallet. It paid 1 USDC to Base from credit with one signature ([`842e7b9f`](https://stellar.expert/explorer/testnet/tx/842e7b9fc284d2e903301f1a9be5859d81b0aae056bb5d615a056079a9e1e9cd)), and 1.000000 arrived ([`0x9f15de`](https://sepolia.basescan.org/tx/0x9f15deb3da005c0e0a0297dc888c931ea9518646e09c98537debd1b1bf85230c)). Home showed 1.06 borrowed. Veltrin's demo payer then paid its 2 USDC invoice from Base ([`0xec2c9c`](https://sepolia.basescan.org/tx/0xec2c9c59dab303f7a74cbe83fc67ee8f4558824460fefd6733401c86ca071615)). The split ([`7323cd6f`](https://stellar.expert/explorer/testnet/tx/7323cd6f9e2b175a6120c45eae237bb813a73853b88e975869fa5ab038eed83b)) repaid 1.000131, kept 0.4000524 and sent on 0.6000786, with no signature from the owner. Home showed 0.06 borrowed, and all 20 XLM were still pledged. The passkey is held by Chrome's virtual authenticator | [run](evidence/passkeys/passkey-loop-c8738cdd856c.json) |

### The vault before it, on a pool since retired

These runs used the earlier demo vault, `CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX`, with the same code on Veltrin's own deployment of Blend v2.1, on 28 Dec 2026. That pool is retired, the vault repaid and withdrew everything there ([record](evidence/demo/leave-retired-pool-CBQNWCZU.json)), and its runs stay on record as they were. Each evidence file is named after that code.

| Run | Result | Evidence |
|---|---|---|
| Payout to Arbitrum Sepolia, half sold and half borrowed | Sold 4.1263255 XLM and borrowed 1.5394305 USDC in one transaction. 3.000000 arrived, attested 5.5 seconds after the burn and minted 3.5 seconds later | [run](evidence/chains/arbitrum-sepolia-payout-c8738cdd856c.json) |
| Payout to Polygon PoS Amoy, paid by selling XLM | Sold 8.1794637 XLM for 3.0820544 USDC. 3.000000 arrived, attested 5.5 seconds after the burn and minted 4.2 seconds later | [run](evidence/chains/polygon-amoy-payout-c8738cdd856c.json) |
| 25 USDC to Base from credit, then invoices paid from Base and from Arbitrum | Debt went from 6.1449 to 31.1975 after the payout. The 10 USDC invoice from Base split 5.000651 repaid, 2.0002604 reserved and 3.0003906 to the owner, and the 1.5 USDC invoice from Arbitrum split the same way. Debt ended at 25.4467 | [run](evidence/demo/fund-vault-c8738cdd856c.json) |
| One 2 USDC payment to Arbitrum, every plan quoted | Pay 2.0789660 from cash, sell 5.5722887 XLM, borrow 2.0789660 USDC, or sell 2.7861409 XLM and borrow 1.0394830. The planner recommended cash, the owner paid the mix, and 2.000000 arrived, reconciled in 13.2 seconds | [run](evidence/payments/three-plans-c8738cdd856c.json) |
| Income from Polygon PoS Amoy | The payer burned 1 USDC on Amoy, and 1.0000000 arrived on Stellar with no Circle fee. Circle attested 6.7 seconds after the burn, it was minted on Stellar 3.6 seconds later, and it split 0.5000000 repaid, 0.2000000 reserved and 0.3000000 to the owner | [run](evidence/chains/polygon-amoy-income-c8738cdd856c.json) |
| 10 XLM withdrawn through the API | The Credit screen's request, built and relayed by the deployed API. Pledged XLM went from 2,000.00 to 1,990.00 and health from 46.84 to 46.61 | [run](evidence/payments/withdraw-collateral-c8738cdd856c.json) |
| The vault's refusals | Six errors and a stranger's `withdraw_cash`, each a failed transaction that left the vault unchanged | [run](evidence/refusals/vault-c8738cdd856c.json) |

The invoices, the 25 USDC payment and the withdrawal went through `api.veltrin.xyz`, and that vault's activity lists the payment and the invoices' income. It doesn't list withdrawals. The payouts to Arbitrum and Polygon PoS Amoy, the mix and the refusals were sent to the vault without the deployed API. The worker reads them from the chain, so its activity lists them too, each marked as made outside the app.

### The first demo vault, on Blend v2, since retired

These runs used the demo vault before that, `CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6`, with the same code on the retired Blend v2 pool, from 25 to 27 Dec 2026. That vault has been emptied, and its runs stay on record as they were.

| Run | Result | Evidence |
|---|---|---|
| Payout to Ethereum Sepolia, paid by selling XLM | Sold 6.9974992 XLM for 3.1277085 USDC. 3.000000 arrived, attested 7.9 seconds after the burn and minted 11.2 seconds later | [run](evidence/chains/ethereum-sepolia-payout-c8738cdd856c.json) |
| A weekly 1 USDC schedule, cash only | The run due 25 Dec was quoted from the schedule and paid, and 1.000000 arrived on Base. A run before the owner confirmed, a stranger's confirmation and a second quote for the run were refused | [run](evidence/payments/scheduled-run-c8738cdd856c.json) |
| Income from Ethereum Sepolia, gas paid in ETH | The payer approved and burned 1 USDC as two plain transactions, the way a browser wallet pays, for 0.000000061 ETH of gas. Circle attested 20.8 seconds after the burn, the keeper minted on Stellar 5.6 seconds later, and 0.9999 USDC split 0.49995 repaid, 0.19998 reserved and 0.29997 to the owner | [run](evidence/chains/ethereum-sepolia-income-c8738cdd856c.json) |
| An invoice paid by a straight USDC transfer on Stellar | An account on Stellar sent 1 USDC to the invoice's address and reported nothing. The production worker swept it five ledgers later, split 0.50 repaid, 0.20 reserved and 0.30 to the owner, and the API called the invoice paid 81 seconds after the transfer | [run](evidence/payments/stellar-transfer-c8738cdd856c.json) |
| A payout and a refusal outside the app | The owner signed a 1 USDC payout to Base straight to the vault, and a stranger's `withdraw_cash` was refused. The deployed API listed both, marked as made outside the app, 11.4 seconds after the refusal landed, and the worker followed the payout to its mint: 1.000000 arrived, with a 0.052733 fee, 17.3 seconds after | [run](evidence/activity/outside-app-c8738cdd856c.json) |

The schedule went through the deployed API. Its first try hit the API's rate limit after its payment had gone out, which left a second weekly schedule with one paid run. The owner cancelled it, `17c3ff5d`, through `POST /schedules/:id/cancel`, and the activity of that vault, `CDAXBRMA`, still shows both 1 USDC runs to Base.

## What was measured

Every row links to the recorded hashes, amounts and timings.

| Step | Result | Evidence |
|---|---|---|
| The vault owns its Blend collateral and debt | Passed | [G0.2](evidence/gate-zero/G0.2.json) |
| Vault to Base Sepolia, three payouts | 11 to 13 seconds from burn to mint. 1.000000 USDC sent, about 0.94736 arrived, after Circle's forwarding fee of about 0.05264 | [G0.3](evidence/gate-zero/G0.3.json) |
| Base Sepolia to an invoice address | 9 seconds from burn to receipt with fast finality | [G0.4](evidence/gate-zero/G0.4-fast.json) |
| The same route at standard finality | 17 minutes 49 seconds, with no Circle fee | [G0.4](evidence/gate-zero/G0.4-standard.json) |
| A W address payment carries its ID in the event | Passed | [G0.5](evidence/gate-zero/G0.5.json) |
| A failed burn rolls back the borrow | Passed, with the failed transaction on the ledger | [G0.6](evidence/gate-zero/G0.6.json) |
| Any account can apply the owner's rule, and nothing else | Passed | [G0.7](evidence/gate-zero/G0.7.json) |
| Pool price against RedStone | Within 21 basis points | [G0.8](evidence/gate-zero/G0.8.json) |
| Vault to Ethereum Sepolia, paid by selling XLM | Sold 7.4743836 XLM for 3.3411174 USDC in [`2c22c07d`](https://stellar.expert/explorer/testnet/tx/2c22c07dafbcddee639ca0fdb1fd83b6f2e85fb59dfaa4470279810f2076bd59). 3.000000 arrived in [`0x661c1a76`](https://sepolia.etherscan.io/tx/0x661c1a76b25bf68bc666ae2de28c4e448a255e10de0c86f632400d56d0d10916) | [run](evidence/chains/ethereum-sepolia-payout.json) |
| Vault to Arbitrum Sepolia, half sold and half borrowed | Sold 3.4792389 XLM and borrowed 1.539844 USDC in one transaction. 3.000000 arrived, attested in 5.6 seconds and minted 1.1 seconds later | [run](evidence/chains/arbitrum-sepolia-payout.json) |
| Arbitrum Sepolia to an invoice address | 1.000000 sent, 0.999870 arrived. Split 0.499935 repaid, 0.199974 reserved, 0.299961 to the owner | [run](evidence/chains/arbitrum-sepolia-income.json) |

## Sell or borrow

`POST /quotes` takes a vault, a recipient, a destination chain and the amount the recipient should
get. It reads the vault's cash, its Blend position and the pool's prices, then prices every plan:
cash, a sale, cash plus credit, credit, and a sale plus credit. Each shows what it sells and
borrows, the debt and health before and after, the borrow rate, what the sale costs against the
pool's price, and why it can't be used if it can't. Borrowing is off unless the request sets
`allowBorrow`. Health is computed with the pool's own rounding. The v2.1 pool's oracle is Veltrin's deployment of
Blend's oracle-aggregator over Reflector, so Reflector is the pool's own price, and the API compares it
with one other feed, RedStone, before it builds a payment from credit. The vault makes no such check, so a
borrow the owner signs straight to the vault skips it. New credit is refused when the pool's own price
is missing or over 15 minutes old, when RedStone's price is stale or more than 200 basis
points from the pool's, and when RedStone has no fresh price at all. RedStone counts as fresh for
its published heartbeat plus an hour, 25 hours for XLM and 13 for USDC. The retired v2 pool, priced by its operator's mock oracle,
was checked against both Reflector and RedStone.

Sales go through the Soroswap router to its XLM and Circle USDC pair, called by the vault itself,
with a minimum out 1% under the quote. Soroswap's testnet pair is deep enough for these payments, so no
Stellar DEX path payment is used. Its price isn't the market's: on 30 Dec 2026 it paid about 0.37 USDC
for an XLM the pool's oracle priced at 0.11, so a sale here looks more than three times better than it
would be with real money.

The owner picks a plan, and `POST /quotes/:id/transaction` returns the one transaction to sign.
`POST /payments` accepts it only if it is that exact transaction, signed by the vault's owner,
before the quote expires two minutes after it was given, and only if the prices still pass. A quote
pays once. The API never holds the owner's key. It holds two keys of its own: the fee account's
Stellar key, which pays network fees through the fee relay, and the optional demo payer's testnet
Base key above. Neither can move a vault's money. Calling the vault contract directly skips the API's price
checks. The contract itself enforces only the pool's health limit.

| Check | Result | Evidence |
|---|---|---|
| One 2 USDC payment to Arbitrum, quoted three ways | Sell 4.6995894 XLM, or borrow 2.079917 USDC, or sell 2.3497919 XLM and borrow 1.0399585. The owner paid the mix: debt 1.0399 to 2.0799, XLM 989.05 to 986.70. 2.000000 arrived, reconciled in 13.9 seconds | [run](evidence/payments/three-plans.json) |
| Paid 0.5 USDC to Base from credit | The recipient got 0.500000. Debt went from 8.0000056 to 8.5526756 and health from 23.72 to 22.19, as reviewed. Reconciled in 15.8 seconds | [run](evidence/payments/payment-from-credit.json) |
| The same quote, signed by another account | Refused, nothing sent | [run](evidence/payments/payment-from-credit.json) |
| The same signed transaction sent twice | Refused the second time | [run](evidence/payments/payment-from-credit.json) |
| The planner's borrow limit | In simulation, never sent, the pool accepted 0.01 USDC under it and refused 0.01 over it with `InvalidHf` | [run](evidence/payments/credit-limit.json) |

## Invoices and schedules

`GET /invoices/:id.pdf` and `GET /vaults/:id/invoices.csv` export invoices. Anyone can ask for an
invoice, so one is listed, exported and watched only once the owner has opened its address. A schedule is created
with `POST /schedules`, which returns a transaction for the owner to sign. Like a SEP-10 challenge
it has sequence number 0, so the network can never accept it. Its data entry carries a digest of
the schedule's terms, and `POST /schedules/:id/confirm` checks that the vault's owner signed it
before its ten-minute time bound ran out. Until then the schedule isn't listed and can't be quoted.
Each run has an ID derived from the schedule and its due day, so a run is quoted and paid once. A
run stays open for three days, or until the next one is due if that comes first. After that it is skipped, never paid late or twice.
The calendar only shows runs the total limit still has room for. The owner stops a schedule the same way: `POST /schedules/:id/cancel`
returns a sequence-0 transaction naming that schedule, and `POST /schedules/:id/cancel/confirm`
checks the owner signed it. It checks the signed transaction against what it says, the schedule it
names and a time bound ending within ten minutes, so a stranger asking to cancel again can't replace
the one the owner is signing. Paid runs stay paid, and the schedule is no longer listed or quoted.
In the app, each schedule under Pay on a schedule has **Cancel this schedule**, then **Sign to cancel**.

| Check | Result | Evidence |
|---|---|---|
| A weekly 1 USDC schedule for invoice VT-2026-012, cash only | The run due 24 Dec was quoted from the schedule and paid: burn [`e4863e32`](https://stellar.expert/explorer/testnet/tx/e4863e3243532014bcc855dec6e1681888eeec15aa9bd30a26222bcb87e46f43), 1.000000 minted on Base in [`0x3e7595f9`](https://sepolia.basescan.org/tx/0x3e7595f9dcf105e5ea7abc154e15f890c0d3b141775803efba180569cffa0e00), reconciled in 15.8 seconds | [run](evidence/payments/scheduled-run.json) |
| A run before the owner confirmed the schedule | Refused | [run](evidence/payments/scheduled-run.json) |
| A confirmation signed by someone else | Refused: the vault's owner did not sign it | [run](evidence/payments/scheduled-run.json) |
| A second quote for the same run | Refused | [run](evidence/payments/scheduled-run.json) |

A browser wallet has confirmed and cancelled a schedule on the deployed app: Varial signed both
transactions with sequence number 0
([record](evidence/payments/schedule-wallet-consent-c8738cdd856c.json)). A wallet that refuses to
sign such a transaction can't confirm a schedule.

A Stellar payout can't pay a Veltrin invoice, since both sit on Stellar and CCTP only crosses
chains. The scheduled run pays the invoice it names in its memo to the recipient's Base address.

## What the activity shows

A vault's activity lists its payments through the app, and what the chain shows that the app
didn't make: payouts the owner signed some other way, and calls the vault refused. The API marks
those two `madeOutsideApp`. The worker registers each payout it finds as a payment and follows it to
its mint the way it follows the app's, so its row reaches Delivered and opens a receipt with both
chains' hashes, what arrived and Circle's fee. A refused call opens its Stellar transaction. A
payout to a chain the registry doesn't list stays an event, with only its burn.

The worker follows every vault the app has a payment, invoice or schedule for. Every 10 seconds it
reads each vault's events from Stellar RPC and stores them, the first time from the oldest ledger
the RPC holds, about 7 days back, then from where the last pass stopped. A failed call publishes no
events, so the worker also reads the failed transactions of each vault's owner, and of the accounts
in `FOLLOW_ACCOUNTS`, from Horizon. `compose.yaml` sets that to the stranger account, the Stellar
account the gates sign with as someone who isn't the owner (`STRANGER_SECRET`). What it stores stays
listed after the RPC drops it. Anything older than the RPC's window when the worker first read a
vault is only in the evidence files and this README. When the worker learns of a vault, it also
reads its owner's and those accounts' whole Horizon history once for refused calls on it. Testnet
Horizon at `horizon-testnet.stellar.org` keeps every ledger since the last testnet reset, so that
reaches each account's first transaction. A smart account has no Horizon history of its own, since
the fee relay sends its calls, so the worker reads refused calls only for owners that are Stellar
accounts.

Horizon is used only where Stellar RPC can't answer. RPC has no history by account, and it keeps a
transaction for about 7 days, so the worker reads refused calls from Horizon's account history in
`apps/worker/src/chain-history.ts`. Passkey sign-in reads the transaction that deployed the account
from Horizon once it's older than that. Two scripts read old history the same way: `pnpm check:sources`
reads the transaction that deployed the Blend pool, and `scripts/gates/blend-oracle.ts` lists every
call its set-up key made. Every other read and every send, in the API, the worker, the app and the
scripts, goes through Stellar RPC.

`scripts/gates/outside-app.ts` checks it end to end against a deployed API: the owner pays out
straight to the demo vault, a stranger sends a call it refuses, and the gate waits until the
activity that `/demo` renders lists both and shows the payout delivered
([run](evidence/activity/outside-app-c8738cdd856c.json)).

## How a transfer survives a crash

For each Stellar transaction in a transfer, the worker saves the hash before sending it. After a crash, the next
worker looks that hash up and carries on. Its own EVM mint isn't saved first: the
next worker finds it through Circle's attestation. If Circle never reports a mint, that transfer waits with no deadline. It never burns twice, because a burn is signed once: by
the owner, or for a passkey account's schedule by the scheduler key, whose rule allows one payment a
period. It can't deliver twice, because CCTP accepts each message once.
If somebody else delivers a payment or applies the rule first, the worker finds their transaction
and records it.

Circle's forwarding service doesn't deliver to Stellar, so the worker mints every payment coming in by
calling `mint_and_forward` on Circle's CctpForwarder contract, as anyone holding the attestation can.
Payout burns ask that service to mint on the destination chain. If no mint lands
within two minutes, the worker mints it with an EIP-7702 gasless call: Circle's paymaster takes the
gas in USDC and Pimlico's public bundler submits it, so the worker holds no ETH. On Arbitrum
Sepolia, a payout asked the forwarder but allowed it no fee, so it had no reason to deliver. The deployed
worker waited out the two minutes and minted it itself, 121 seconds after the payout was recorded
([run](evidence/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json)). The run on Base Sepolia had
Circle's forwarding off, so the worker minted with no wait ([run](evidence/settlement/out-own-relay-crash.json)). The app's `/limits` page and [Limits](#limits) give its status on each chain. A worker also polls
every invoice address once a minute and allocates 0.10 USDC or more that no transfer is following. In the same
minute it reads the burns Circle's messenger logged on all four chains, and follows any of 0.10 USDC or
more into an invoice that nobody reported, so a payer who closes the page still pays.

These runs used the real worker as its own process and real testnet transfers. A crash means the
process was killed with SIGKILL. Times start when the transfer is recorded. They were recorded on
25 Dec 2026 against vault `CD557YTMPUSJ4JYIHJ6Q3S4FHVWMBCL6QB46CTO64P2DIDU67XQ35OTN`, on the current
vault code `c8738cdd` and the retired Blend v2 pool, under a disposable owner key made for them
([deploy record](evidence/deploy/vault-c8738cdd856c-CD557YTM.json)). The production worker doesn't
follow that vault, so the runs' own workers were the only ones racing for each payment, and a run
that kills its worker can't be finished early by the deployed one.

| Scenario | Result | Evidence |
|---|---|---|
| Payout with two workers running | Reconciled in 11.4 seconds, one burn and one mint | [run](evidence/settlement/out-two-workers.json) |
| Worker killed after the burn, replaced 20 seconds later | Reconciled 28.7 seconds in, one burn and one mint | [run](evidence/settlement/out-crash-after-burn.json) |
| Worker killed as it delivered a payout itself | Retried the same message, reconciled in 56.8 seconds | [run](evidence/settlement/out-own-relay-crash.json) |
| Burn signed but never sent | Reported as not sent after it expired, at 66 seconds, vault unchanged | [run](evidence/settlement/out-never-sent.json) |
| Incoming payment, fast finality | Received and divided by the rule in 16.6 seconds | [run](evidence/settlement/in-fast.json) |
| Incoming payment, standard finality | Received and divided by the rule in 19 minutes 4 seconds, with no Circle fee | [run](evidence/settlement/in-standard.json) |
| Incoming payment, worker killed twice | Same two transactions picked up, 39.2 seconds | [run](evidence/settlement/in-crash-twice.json) |
| Delivered and divided by another account | Found both transactions and sent none | [run](evidence/settlement/in-settled-by-others.json) |

Two paths have only been tested without a network: renewing a fast attestation, which lapses after
about a day, and answering a rate limit from Circle.

## What the vault refuses

Each contract error has a test that hits it, and the ones a call can reach without changing the
vault were sent to testnet as real transactions against the earlier demo vault, `CBQNWCZU`, wasm
`c8738cdd`. Each failed with `invokeHostFunctionTrapped` and left the vault's cash, reserve and rule unchanged
([run](evidence/refusals/vault-c8738cdd856c.json)). The same calls failed the same way against the
selling vault, wasm `15cc1aa8` ([run](evidence/refusals/vault-15cc1aa8b5f4.json)).

| Error | Test | Failed on testnet |
|---|---|---|
| `InvalidAmount` (1) | `zero_and_negative_amounts_are_refused`, `a_negative_borrow_in_a_mix_is_refused` | [`ecc2d25b`](https://stellar.expert/explorer/testnet/tx/ecc2d25bf6cd87334b68b49a5913c96b0cc0e9ebc3bfe83d5424cb0cc980833c) |
| `InvalidRule` (2) | `rejects_a_rule_over_one_hundred_percent` | [`7c46eb46`](https://stellar.expert/explorer/testnet/tx/7c46eb46c372e3e813e963ad5655f083505296c99460a51b99b34570f79e778d) |
| `RuleNotSet` (3) | `allocate_needs_a_rule` | Test only |
| `RulePaused` (4) | `a_paused_rule_leaves_funds_for_the_owner_to_recover` | Test only |
| `NothingToAllocate` (5) | `a_receipt_is_allocated_once` | Test only |
| `InsufficientCash` (6) | `pay_out_needs_the_cash_it_burns`, `repay_needs_cash_outside_the_reserve` | [`be2d0427`](https://stellar.expert/explorer/testnet/tx/be2d04275877a1bcefcb4a6734286b11577e65caffc1768d4925c012e1a867f7) |
| `InsufficientReserve` (7) | `releasing_more_than_the_reserve_is_refused` | [`6b3027b7`](https://stellar.expert/explorer/testnet/tx/6b3027b709a3f40b878e3d526c9cffb5e5f717d327ddc04d8266cd3b1448df5c) |
| `NotCctpPrecision` (8) | `rejects_amounts_cctp_cannot_represent` | [`96367901`](https://stellar.expert/explorer/testnet/tx/96367901e8eed7816f334318fdbf732fe7e9906c241cbc67f714c3d82e656f6a) |
| `InvalidSale` (9) | `selling_usdc_or_with_no_floor_is_refused` | [`dea8b3fe`](https://stellar.expert/explorer/testnet/tx/dea8b3fe52838740826d0be7b42b4dcd0a1eaf1de2a4eda17ffe9e0e615f957b) |
| Not the owner | a `mock_auths` test for each owner-only function | [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82), a stranger's `withdraw_cash` |

The three test-only errors need a vault with no rule, a paused rule, or an empty invoice address.
Simulation refuses those calls, and no call that passes reads the same ledger entries, so the
failed transaction can't be built from one.

## Where things are

- `contracts/stellar/vault`: the vault, its income rule, and its Blend, Soroswap and CCTP calls
- `contracts/stellar/collection`: one receiving address per invoice
- `packages/domain`: settlement states, finality settings, Blend's health and rate math, the
  funding planner, schedules and the price checks
- `packages/chains`: Stellar, the EVM chains, CCTP, Blend, Soroswap and price feed calls, the chain
  registry and the official sources
- `packages/store`: transfers, leases, history, quotes, invoices and schedules in Postgres
- `apps/worker`: the settlement worker, the invoice poller, and `reconcile`, which checks finished
  transfers on chain again
- `apps/api`: health, quotes, payments, receipts, vault positions, invoices, schedules and the relay
  for the owner's signed transactions
- `apps/web`: the landing and the app, in React with Vite
- `scripts/gates`: the scripts behind the evidence. Copy `.env.example` to `.env`, fill in funded
  testnet keys, and run one with `pnpm gate scripts/gates/settlement.ts`. The payment and
  settlement gates start their own API and worker against testnet. The live API still lists their
  payouts on a vault it follows, marked as made outside the app. With `VELTRIN_API=https://api.veltrin.xyz` the payment gates go through
  that API instead, as the web app does, which is how the demo vault's history was made.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): both payment sequences and the transfer state
  machine. [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md): what each party could do and what stops it

## Testnet contracts

| Contract | Address | Code |
|---|---|---|
| Demo vault | `CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X` | `c8738cdd` from commit `2a643b8`, on the official Blend v2.1 pool |
| Earlier demo vault | `CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX` | `c8738cdd` from commit `e3a1da6`, on the self-deployed Blend v2.1 pool, emptied |
| Its invoice address | `CCFB5OAZ2NTQPMU4AFBC464EWSTEKBH46AGCAJZUIPQL5B67VHXSFK36` | `dba4f5e1` from commit `e3a1da6` |
| Demo vault before that | `CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6` | `c8738cdd` from commit `5431fbd`, on Blend v2, emptied |
| Its invoice address | `CA7TSMIIM6WHRRXVJ6GA7HC5BUGBE6YAXWOJERJ5DXE2A5EDGMESDYCG` | `dba4f5e1` from commit `5431fbd` |
| Selling vault | `CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT` | `15cc1aa8` from commit `15b7b79`, on Blend v2, retired and still owing about 2 USDC there |
| Its invoice address | `CA3TGWHV7TCQH7REAEZBKMGPWO2WESTZK55M25WGCQUYI2BBIXF7FUGA` | `dba4f5e1` from commit `15b7b79` |
| First demo vault | `CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR` | `784bc0ba` from commit `eef167d`, no sale, on Blend v2, retired and still owing about 21 USDC there |
| Vault policy | `CDG6ENVTAUQPJLERJMSI7SG3KGLVPLX23PBK2W42KFTGVYT6AFWEOH36` | `674f0e44` from commit `6660bbf`, new and not audited |

The vault policy, [`contracts/stellar/vault-policy/src/lib.rs`](contracts/stellar/vault-policy/src/lib.rs),
is new Veltrin code and has not been audited. It's a policy for OpenZeppelin's smart account,
`stellar-accounts` v0.8.0, that lets the account's scheduler key call one vault function, `pay_out`
to one recipient on one chain or `repay`, up to a cap per call and at most once a period, with no
owner signature. It has no admin and no upgrade. A schedule is revoked by removing its whole
context rule with `remove_context_rule`, never with `remove_policy`, which would leave the scheduler
free to make any call to the vault. On testnet the scheduler key alone paid twice, a period apart,
and the policy refused a payment over the cap, to another address, to another chain, with a fee
limit over the cap, too early, and to another function. After the rule was removed, the next
payment was refused. The payments were sent. Each refusal is the network's answer to a simulation of the
signed call, which was never sent ([run](evidence/policy/vault-policy-674f0e440032.json),
[deploy record](evidence/deploy/vault-policy-674f0e440032.json)). A second run repaid a vault's
debt from its cash with the scheduler key alone, and refused a repayment over the cap, another
function, an early repayment and, once the rule was removed, the next repayment, in simulation too
([run](evidence/policy/vault-policy-repay-674f0e440032.json)).

Automatic repayment runs on it. The owner of a vault a smart account owns sets a daily cap through
the API, which builds the rule, and turns it on only once the chain shows that cap. Veltrin's worker
then repays the vault's debt from its cash once a day, up to the cap, signed by a scheduler key of
its own. That key holds no XLM, since the API's fee relay pays its fees. Through the deployed API and
worker, an owner key set a 0.3 USDC cap, the worker repaid 0.3 USDC on its own in
[`f7ab6ee3`](https://stellar.expert/explorer/testnet/tx/f7ab6ee3fd4b60cb0acfc7f3fb1fb2bb9c542c83dd1935f76c8dc1e1dca6cd09),
and the owner revoked the rule in one step
([run](evidence/policy/automatic-repayment-674f0e440032.json)).

A payout schedule on such a vault runs the same way. The owner signs its rule once, and the worker
pays each run with the scheduler key alone, from the vault's cash only. Through the deployed API and
worker, the first run of a weekly 1 USDC schedule paid in
[`328429cf`](https://stellar.expert/explorer/testnet/tx/328429cf7e9f1ca430713712c5b626df4c81369566d3c2a193dd2a74f6859f66),
1.000000 arrived on Base, and the owner cancelled it in one step
([run](evidence/policy/scheduled-payout-rule-674f0e440032.json)). In the app, a passkey owner sets
and turns off the repayment cap on `/app/rules` and adds or cancels a schedule's rule on the
Scheduled page. Those screens have no recorded run from a phone yet. A schedule on a vault an
account owns still needs the owner's signature run by run.

`pnpm check:wasm` builds the contracts and checks the demo vault, its invoice address and the vault
policy run the code this tree builds, byte for byte, on a Mac with Apple silicon, where the deployed code
was built. Rust gives the vault and the policy other bytes of the same size on Linux x64, so there the
check holds the build to those. CI runs it on both. [`evidence/deploy/`](evidence/deploy) records each deploy:
the wasm hashes, the commit and CLI they were built with, and the upload and deploy transactions.

The evidence index, [`evidence/README.md`](evidence/README.md), names the vault code each file ran
against and the Blend pool its vaults used. Files named `-c8738cdd856c` ran against today's code: the
newest on the demo vault `CAIETK7V`, or a fresh vault, on the official Blend v2.1 pool, others on the
earlier demo vault `CBQNWCZU` on the self-deployed one, and those up to 28 Dec 2026 on `CDAXBRMA` on Blend v2. Runs redone on the official v2.1 pool keep the self-deployed pool's
version under [`evidence/v2.1-self-deployed/`](evidence/v2.1-self-deployed).
Files that name `CBE4MCWS` ran against `15cc1aa8`, which counts what an invoice address reports
having swept rather than its own balance change and publishes no events for the owner's changes. Files that name
`CA3WDTUV` ran against `784bc0ba`. There the rule's repayment cap applies to each `allocate` call
rather than to each invoice, so allocating after every payment can repay more than one allocation
at the end. The settlement runs and the first payment runs don't record which vault they used.

One deploy can't sell. `CB37XSPUBCSSC7YP7QE3FANYIYOHUC3PMWIQ66BY6VX2DAKAXWOVL23A` runs
`d5286a90`, built from a stale `target/` that no commit builds. Its release build read the vault's
USDC balance between authorising the router's transfer and the swap, so every sale failed on chain.
The fix is in commit `ab880ec`. Every other entry point matches the current code, so the API
still serves that vault, to read, fund, withdraw and pay out, but never offers it a sale.

### Blend v2.1

New vaults use `CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM`, a pool that Blend's
official v2.1 pool factory deployed, backed by Blend's official testnet backstop. The Blend team sent
the pool's admin 500 BLND:USDC LP tokens for this backstop, and all 500 went into it for this pool,
worth 212,605.36 BLND and 6,208.79 of Blend's own test USDC, which isn't Circle's, over Blend's threshold of
`floor(blnd)^4 x floor(usdc) >= 10^25` in whole tokens. Veltrin administers the pool. All 9
transactions are in [`evidence/blend/official-pool-v2.1.json`](evidence/blend/official-pool-v2.1.json).

| Contract | Testnet address | Wasm | Whose |
|---|---|---|---|
| Lending pool | `CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM` | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | Deployed by Blend's official factory, administered by Veltrin |
| Pool factory | `CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS` | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | Blend's official v2.1 factory, the one its backstop stores |
| Backstop | `CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI` | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | Blend's official testnet backstop, the one Blend's app ships with |
| Backstop's Comet pool | `CBHZQXQFXPSQSG7DP5GKM6WQ6GOLNDKJNDY2OCPU3GDFE27OXUF6JIBV` | `d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687` | Blend's BLND:USDC pool |
| Emitter | `CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | Blend's |
| Price oracle | `CC3HDO7LLSKTRECNDTDROK7HY6ODAWUTJZL6WWCMO5PA5SHLTPSOASQB` | `41df04894bf2d8291492326f7a6ab9c90a90cc9828e31990ce8aeeab42680bfd` | Veltrin's deployment of [oracle-aggregator v2.0.0](https://github.com/blend-capital/oracle-aggregator/releases/tag/v2.0.0_oracle-aggregator_cli22.0.1), over Reflector. Its admin is its own address |

The pool lends Circle's testnet USDC and XLM, with the reserve settings of Blend's own Testnet v2.1
pool `CB3447A4`. It takes 10% of interest for the backstop, as Blend's pool does. blend-utils' own
scripts ran every step they cover: `setupPool`, `setupReserve`, `fund-backstop`, `set-status` and
`update-status`. The pool became active the way Blend intends, through a backstop deposit and then
`update_status`, never an admin shortcut: `set_status(3)` once and then `update_status` to active,
which matches Blend's own test setup.

The pool isn't in the backstop's reward zone, which holds only Blend's own `CB3447A4`, so it earns
no BLND emissions, and Blend's testnet app, which lists the pools in the reward zone, doesn't show
it. Veltrin claims no emissions and reads the pool directly, so it needs neither.

blend-utils' own list of testnet contracts still names v2's factory and backstop. The v2.1 addresses
above come from the settings Blend's app ships with and from the v2.1 backstop's own storage, as
[Official sources](#official-sources) shows.

Veltrin runs no liquidation bot for this pool, which Blend tells pool creators to do. If a vault's health
fell below 1, anyone could liquidate it, but nobody is set up to, so its debt could go bad.

Before the official backstop could be funded, vaults used Veltrin's own deployment of Blend v2.1's
contracts, from Blend's own code, brought up with
[blend-utils](https://github.com/blend-capital/blend-utils/tree/b05242df30b6b6caf9d317646f754541824a5a8b)
and Veltrin's own key. That deployment isn't part of Blend's official testnet deployment. It's
retired: the API lends nothing new against it, and its vaults can still repay and withdraw there, as
the earlier demo vault did ([record](evidence/demo/leave-retired-pool-CBQNWCZU.json)). Each of its
contracts runs the same wasm, byte for byte, as Blend's own v2.1 contracts on testnet and mainnet:

| Contract | Veltrin's testnet address | Wasm | Blend's own, testnet | Blend's own, mainnet | Source |
|---|---|---|---|---|---|
| Pool factory | `CAJYMR6LU5NLU4HK73MCMMTLAMGBOLX2UBYXOTF5WH4ULPTVJ37ATUPT` | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | `CBZXXYZK…73PS` | `CACUXRNB…63AL` | [blend-contracts-v2 v2.0.0](https://github.com/blend-capital/blend-contracts-v2/tree/c19abee5b9be4f49e0cda9057e87d343e5dcc095) |
| Backstop | `CCH3AIAQM7NQGUC6NBGRQEXRQVXQM4XIPG54YJZL6WN6VNKQG5OUZ5EB` | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | `CBGSFY6N…U6DI` | `CCS4AZ5O…OQMJ` | blend-contracts-v2 v2.0.0 |
| Lending pool | `CDTNXULE7FLUTTCHDUN6ZPY5T2F4DUSLHDTCKUP45QYZGRGWWB6H4ALV` | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | `CB3447A4…A52Q` | `CBAKAZUE…QWAO` | blend-contracts-v2 v2.0.0 |
| Emitter | `CCEDV4PJ7KBULU2OGMORIQVTA3UJPHFUSKY2VX2KYTYUT7SMZI5XZZF5` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | `CC3WJVJI…3KZ6` | `CCOQM6S7…RGRR` | [blend-contracts v1.0.0](https://github.com/blend-capital/blend-contracts-v2/blob/c19abee5b9be4f49e0cda9057e87d343e5dcc095/emitter/README.md), which v2 uses |
| Backstop's Comet pool | `CCPTXWCTOA2SAHO2T5ENTSPKTZLYRD3UCVRY2QVGFDSWXOAUB324FUQN` | `d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687` | `CBHZQXQF…JIBV` | `CASYAKK3…MIHE` | [comet-contracts-v1 v1.1.0](https://github.com/CometDEX/comet-contracts-v1/tree/v1.1.0) |

It had the same reserves and oracle and reached active the same way, after blend-utils'
`deployBlend` brought up its factory, backstop and emitter. All 36 transactions are in
[`evidence/blend/pool-v2.1.json`](evidence/blend/pool-v2.1.json).

Its backstop holds two test tokens of Veltrin's own, so nothing can mistake them for Blend's BLND or
Circle's USDC. VLTSTAKE (`CBTAZNTS3JE2HD27DTI4YEJCINBPNDU7KJAFE4CTR3ZKU7M56ESTWJAK`) stands where
BLND does, as the 80% side of the backstop's Comet pool and the token the emitter mints. VLTPAIR
(`CD6ZTREFBD7MKSYUXZBT7D5LREGB7AWGVON5S6MJ7WH5JYAQVMGHRF7V`) stands where USDC does, as the 20%
side. Their issuer, `GCYJLUXXYWL7QGBDB6EWDJQRXNXZKG7Q6ENOWRX3OR65MKYA52OXMKLC`, issued exactly what
the threshold needs plus a 5% margin, handed VLTSTAKE to the emitter, then locked itself, so no more
of either can be issued. The pool's threshold, from `pool/src/pool/status.rs`, is
`floor(stake)^4 x floor(pair) >= 10^25` in whole tokens. With the Comet pool started at 4 VLTSTAKE
to 1 VLTPAIR, both sides are priced alike at 80/20, so `256 x pair^5 >= 10^25 x 1.05`. That gives
33,312 VLTPAIR and 133,248 VLTSTAKE, a product of 1.0501 x 10^25. `stake^4 x pair` is the Comet
pool's invariant to the fifth power, so no swap can bring the backstop under the threshold.
[`contracts/stellar/vault/src/test_blend_v21.rs`](contracts/stellar/vault/src/test_blend_v21.rs)
runs the same steps on Blend's pinned code, and the vault borrowing from the result.

Until 28 Dec 2026 every vault used `CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW`, a
Blend v2 pool that Blend's official factory deployed, in transaction `e0c6be31…`, for a third party
who administers it and runs the mock oracle that prices it. It's retired: the API lends nothing new
against it, and its vaults can still repay and withdraw there, as the earlier demo vault did
([record](evidence/demo/leave-retired-pool-CDAXBRMA.json)). On 30 Dec 2026 three older vaults of
Veltrin's still held XLM there, and two of them, `CBE4MCWS` and `CA3WDTUV`, still owed it 2.08 and 20.86
USDC, priced by that mock oracle. Its runs keep their records, labelled v2.

v2 was retired because of an exploit on mainnet. On 25 Aug 2026 a bug in Comet v1.0, which let a pool
swap a token for itself and record a reserve lower than what it held, was used to take about 717,000
USDC from the BLND:USDC pool whose shares Blend's v2 backstop holds ([DefiLlama's list](https://defillama.com/hacks),
[the fix](https://github.com/CometDEX/comet-contracts-v1/pull/12)).
Blend's own contracts weren't the ones at fault, but the damaged backstop put every v2 pool on ice, so
none could lend ([Blend v2.1 proposal](https://github.com/blend-capital/blend-contracts-v2/discussions/64)).
v2.1 is the same audited v2 pool, factory and backstop code with a new backstop token on
[Comet v1.1.0](https://github.com/CometDEX/comet-contracts-v1/releases/tag/v1.1.0), which refuses that swap, and Blend's app has listed it since
[October](https://github.com/blend-capital/blend-ui/pull/238). Veltrin kept using a v2 pool on testnet, where it still lent,
until 28 Dec 2026, four months after the exploit. That was late, and nothing in Veltrin lends against v2 now.

Testnet rent is paid ahead. `pnpm gate scripts/extend-ttl.ts` extends every code and instance
entry due within 60 days to 90 days and records each live-until ledger under
[`evidence/rent/`](evidence/rent). Each collection also extends its own instance on every
sweep, and the worker renews the address of every invoice that's open or holds money, restoring one that
was already archived.

## Official sources

Every address Veltrin trusts and doesn't own, beside the RPC nodes it reads through, with the official
page it came from. `pnpm check:sources` reads each one and fails if any differs, if the code behind
Circle's Stellar contracts or the signature verifiers has changed, or if this table drifts from
[`packages/chains/src/sources.ts`](packages/chains/src/sources.ts). It needs no keys. The WebAuthn and
Ed25519 verifiers decide whether every passkey, recovery and scheduler signature is valid.

| What | Network | Address | Source | Checked by |
|---|---|---|---|---|
| USDC issuer | Stellar testnet | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| USDC asset contract | Stellar testnet | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | [developers.stellar.org](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset) | CLI derivation |
| XLM asset contract | Stellar testnet | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | [developers.stellar.org](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset) | CLI derivation |
| CCTP TokenMessengerMinter | Stellar testnet | `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` | [developers.circle.com](https://developers.circle.com/cctp/references/stellar-contracts) | docs table |
| CCTP MessageTransmitter | Stellar testnet | `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY` | [developers.circle.com](https://developers.circle.com/cctp/references/stellar-contracts) | docs table |
| CCTP CctpForwarder | Stellar testnet | `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` | [developers.circle.com](https://developers.circle.com/cctp/references/stellar-contracts) | docs table |
| Circle attestation API (sandbox) | CCTP testnets | `https://iris-api-sandbox.circle.com` | [developers.circle.com](https://developers.circle.com/cctp/references/technical-guide) | docs table |
| Blend v2.1 backstop | Stellar testnet | `CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI` | [github.com](https://github.com/blend-capital/blend-ui/blob/a10974f661ad646c701c10203739aca7ee03aa3a/.env.testnet) | published config |
| Blend v2.1 pool factory | Stellar testnet | `CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS` | [stellar.expert](https://stellar.expert/explorer/testnet/contract/CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI) | contract storage |
| Blend v2 pool factory, retired | Stellar testnet | `CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6` | [github.com](https://github.com/blend-capital/blend-utils/blob/3e719416a3c8c3ada8cc1e82ac088953c087205d/testnet.contracts.json) | docs table |
| Blend v2 pool lending Circle USDC, retired | Stellar testnet | `CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW` | [stellar.expert](https://stellar.expert/explorer/testnet/tx/e0c6be314bcb13286c629223e90d8d5f29773ff397ae6db78750112f646535ae) | deploy transaction |
| Reflector external prices | Stellar testnet | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [orchestrator-testnet.reflector.network](https://orchestrator-testnet.reflector.network/config) | docs table |
| RedStone price adapter | Stellar testnet | `CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3` | [github.com](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/88bfc0b3a13239c38ec97405a70270dae3ac9961/packages/stellar-connector/stellar/redstone_adapter-id.testnet) | docs table |
| Soroswap router | Stellar testnet | `CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD` | [github.com](https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json) | docs table |
| Soroswap factory | Stellar testnet | `CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY` | [github.com](https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json) | docs table |
| WebAuthn verifier, passkeys | Stellar testnet | `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F` | [github.com](https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md) | docs table |
| Ed25519 verifier, recovery and scheduler keys | Stellar testnet | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` | [github.com](https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md) | docs table |
| Smart account code, by wasm hash | Stellar testnet | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` | [github.com](https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md) | docs table |
| USDC | Base Sepolia | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Base Sepolia | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Base Sepolia | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| USDC | Ethereum Sepolia | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Ethereum Sepolia | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Ethereum Sepolia | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| USDC | Arbitrum Sepolia | `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Arbitrum Sepolia | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Arbitrum Sepolia | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| USDC | Polygon PoS Amoy | `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582` | [developers.circle.com](https://developers.circle.com/stablecoins/usdc-contract-addresses) | docs table |
| CCTP TokenMessengerV2 | Polygon PoS Amoy | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| CCTP MessageTransmitterV2 | Polygon PoS Amoy | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [developers.circle.com](https://developers.circle.com/cctp/references/contract-addresses) | docs table |
| Circle Paymaster v0.8 | All four EVM testnets | `0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966` | [developers.circle.com](https://developers.circle.com/paymaster/addresses-and-events) | docs table |
| ERC-4337 EntryPoint v0.8 | All four EVM testnets | `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108` | [github.com](https://github.com/eth-infinitism/account-abstraction/releases/tag/v0.8.0) | docs table |
| Simple7702Account code | All four EVM testnets | `0xe6Cae83BdE06E4c305530e199D7217f42808555B` | [github.com](https://github.com/wevm/viem/blob/viem%402.58.16/src/account-abstraction/accounts/implementations/toSimple7702SmartAccount.ts) | library source |
| Multicall3 | All four EVM testnets | `0xcA11bde05977b3631167028862bE2a173976CA11` | [github.com](https://github.com/mds1/multicall3/blob/b667d67ecfa5361a81e8f110234ce242613b0012/README.md) | docs table |
| Pimlico public bundler | All four EVM testnets | `https://public.pimlico.io` | [docs.pimlico.io](https://docs.pimlico.io/references/bundler/public-endpoint) | docs table |
| Wallet icons, most wallets | Web app | `https://stellar.creit.tech` | [github.com](https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules) | library source |
| Wallet icon, Scopuly | Web app | `https://scopuly.com` | [github.com](https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules) | library source |
| Wallet icon, OneKey | Web app | `https://uni.onekey-asset.com` | [github.com](https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules) | library source |

"Docs table" means the address is printed on that page. "Published config" means it's a value in the
configuration Blend's own app ships with. "Contract storage" means it's stored in a contract from that
list, and the check reads it from the ledger. "CLI derivation" means `stellar contract id asset`
derives it from the asset, as the page describes. "Deploy transaction" means the check reads the
transaction that created the contract. "Library source" means the address is in the source of a library
Veltrin ships, at that version.

## What's unfinished or mocked

Veltrin runs only on testnets, with Circle's testnet USDC and testnet XLM, so no real money moves,
and none of it has run on mainnet. None of Veltrin's contracts has had a third-party audit. The
newest is the vault policy that lets the scheduler key repay and pay schedules (see [Testnet contracts](#testnet-contracts)).
The oracle-aggregator that prices the pool is Blend's code, and Blend publishes it as an unaudited example.
The demo payer, which pays a checkout invoice of up to 5 USDC from Base when asked, is Veltrin's own
testnet Base key standing in for a client.

RedStone writes a new testnet XLM price when it moves 0.5%, or after 24 hours. New credit pauses if that
price is over 25 hours old, which means RedStone stopped, or more than 200 basis points from the pool's.
Until 30 Dec 2026 the limit was two hours, so a quiet feed paused credit, as a gap of 7,501 seconds did on
29 Dec 2026.
The app's home, Credit page and payment review say why credit is paused, and paying from cash still works.

### Limits

This build has fixed limits, and the web app's `/limits` page lists most of them, with a few more on liquidation and the fee relay.

- Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. No real money moves.
- Payouts go to Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, and income comes from the same four, or as a direct USDC transfer on Stellar.
- One collateral asset, XLM, held in one Blend pool and sold on Soroswap. Credit is in USDC.
- New vaults use one Blend v2.1 pool, deployed by Blend's official v2.1 factory and backed by
  Blend's official testnet backstop.
- A quote must be signed within two minutes and can be paid once.
- The demo payer pays invoices of up to 5 USDC from Base, at most 5 USDC a day to any one vault and 30 USDC a day in total.
- The worker relays a payout made outside the app itself only from 1 USDC, and at most 5 times a vault
  in any 24 hours. A smaller or later one waits with the reason on its receipt, and anyone holding
  Circle's attestation can still finish it, which the worker then records. Payouts made in the app have no such limit.
- The worker's gasless fallback mint, for a payout Circle's forwarder hasn't delivered in two
  minutes, has a recorded run on Arbitrum Sepolia, where the payout allowed the forwarder no fee
  ([run](evidence/chains/arbitrum-sepolia-late-mint-c8738cdd856c.json)). The run on Base Sepolia had
  forwarding off, so it doesn't show the wait ([run](evidence/settlement/out-own-relay-crash.json)). Polygon PoS Amoy has none.
  Pimlico refuses it on Ethereum Sepolia
  ([errors](evidence/chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json)), so payouts
  there rely on Circle's forwarder.
- Requests that write are limited to a burst of 6, then 12 a minute per client, and the fee relay and
  starter XLM to a burst of 4, then 6 a minute. Reads are limited to a burst of 60, then 120 a minute,
  and the MCP server to 30, then 60.
- Owners sign with a Stellar wallet, or with a passkey for a smart account. The fee relay pays a
  passkey account's fees, at most 1 XLM a call and 100 XLM a day in all. There are no API keys or
  webhooks.
- Starter XLM: the fee account sends 20 testnet XLM once to each passkey account its relay deployed,
  at most 400 XLM a day in all, and none while it holds less than 1,000 XLM. Testnet only, and never
  from Friendbot. Past either limit, fund the account from any wallet that can pay a contract address.
- Automatic repayment is only for a vault a smart account owns, at most once a day up to the
  owner's cap. Payout schedules that pay without the owner signing each run are only for such a
  vault too, and pay from cash only. A passkey owner sets the cap on `/app/rules` and a schedule's
  rule on the Scheduled page.
- No third party has audited any of Veltrin's contracts. The newest is the vault policy.
- Invoices only: no carts, products or refunds.

## Where the code came from

All code in this repository was written here, starting on 20 December 2026. The first tree was
built locally and committed in ordered slices, and the chain dates it: the owner's first testnet
transaction was at 11:48 UTC on 20 Dec 2026, and the first vault was deployed at 11:59 UTC. The web app
was built the same way, and about 10,000 of its lines came in five commits on 24 Dec 2026. Those times date
the runs, and the commits when the code was saved, not who wrote it. [`evidence/README.md`](evidence/README.md)
lists which script wrote each proof, when it ran, and the commit it ran from where the file records
it.

Third-party code and its licences are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
Icons are [Lucide](https://lucide.dev), under the ISC licence. The typeface is Switzer from Indian
Type Foundry, loaded from Fontshare's API under the Fontshare licence. No font file is in this
repository.

Logos name the chain, asset or project they stand for, unaltered. Stellar, Base, Circle and USDC
come from each project's brand kit. Ethereum is from ethereum.org's brand assets, Blend from its
media kit, Soroswap and Reflector from their own sites, and RedStone from its brand page, which
asks that the logo not be changed or used to imply endorsement. Arbitrum's kit needs written
permission, so Arbitrum appears by name only. Polygon's mark is from the brand guidelines at
polygon.technology, in its purple on light and white on dark, which the guidelines allow, with
nothing else changed.

## Credits

The Blend team funded the testnet backstop behind Veltrin's pool. They sent the BLND:USDC LP tokens
that took the pool past Blend's backstop threshold, so it could go active on Blend's official v2.1
deployment.
