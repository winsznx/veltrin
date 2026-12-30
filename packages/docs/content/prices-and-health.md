Credit in Veltrin is a Blend loan against the XLM your vault holds, so its safety depends on the price of XLM. Veltrin reads three kinds of price: the Blend pool's own oracle, which decides your health, one RedStone feed, which the API compares the oracle with before it builds a payment from credit, and Soroswap's reserves, which set the price of a sale.

This page covers where each comes from, how your borrowing health is worked out, when new credit stops and what the app says then, and what liquidation means for your collateral.

## Where prices come from

| Price | Read from | Used for |
| --- | --- | --- |
| The pool's oracle | The oracle the Blend pool names in its config, via its `lastprice`. On the v2.1 pool that's Veltrin's deployment of Blend's oracle-aggregator, `CC3HDO7L…`, which reads Reflector | Your health, your credit, and the value a sale is compared with |
| RedStone | RedStone's testnet adapter `CBIHT4HV…` | Checking the pool's price before credit |
| Reflector | Reflector's testnet contract `CCYOZJCO…` | The v2.1 pool's own price, through the aggregator. It checked the retired v2 pool's price |
| Soroswap | The XLM and USDC pair's `get_reserves` | What a sale returns |

Every address is in [Official sources](/docs/official-sources), with the page it came from.

### The pool's oracle

Health is whatever the Blend pool says it is, so Veltrin uses the pool's own oracle price for it, never an outside one. The API reads the pool's config, then asks that oracle for the last price of each asset the vault holds or owes, with its timestamp.

The pool new vaults use, `CB5IEISP…`, was deployed by Blend's official v2.1 factory. Its oracle is Blend's oracle-aggregator, which Veltrin deployed from Blend's own release over Reflector's external USD feed, the same one the retired self-deployed v2.1 pool `CDTNXULE…` reads. The aggregator's admin is its own address, so no key can change which feed prices an asset. Since Reflector is the pool's own price, the API checks the pool against RedStone, the one feed that reads nothing the aggregator reads.

Vaults made before 28 Dec 2026 use the retired v2 pool `CAPBMXIQ…`, which a third party administers with a mock oracle of their own. The API checked it against both Reflector and RedStone, and lends nothing new there now, since Blend [retired v2](/docs/official-sources#why-v2-was-retired) after an exploit of its backstop's token. See [Security](/docs/security#what-veltrin-cant-protect-you-from).

### RedStone and Reflector

Both are price feeds on Stellar testnet. The API reads them directly only to check the pool's price. They never move money, and only the pool's own oracle sets your health. Each counts as fresh for a set time, based on how often it publishes.

- Reflector is fresh for three of its publishing rounds.
- RedStone's price counts as current for its published heartbeat plus an hour: 25 hours for XLM and 13 for USDC. RedStone writes a new XLM price when it moves 0.5%, or after 24 hours, and a USDC price at 0.1% or 12 hours ([its relayer settings](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/97884e9448b5fcc4e2747b7c07a7f3390cb399f1/packages/relayer-remote-config/main/relayer-manifests-non-evm/stellarTestnetMultiFeed.json)). So a price that's hours old means it hasn't moved much, and one past the limit means RedStone stopped.

A feed that can't be read counts as missing, never as agreeing.

### Soroswap reserves

A sale goes through Soroswap's router to its XLM and Circle USDC pair. The planner reads the pair's two reserves and works out what a sale returns exactly as the pair's own `get_amount_out` does, after the pair's 0.3% fee. Soroswap's price never feeds into health. [Fees](/docs/fees#soroswaps-fee-and-slippage-when-you-sell) covers the sale's cost and its 1% allowance.

## The price check

Before it quotes any plan that borrows, and again when you send a signed payment that borrows, the API checks every asset involved.

| Check | Rule |
| --- | --- |
| The pool's price is there | The oracle has a price above zero, with sane decimals |
| The pool's price is recent | Under 15 minutes old, the most its oracle allows. Blend's own limit is 24 hours. |
| Enough fresh feeds | On the v2.1 pool, XLM and USDC each need RedStone's price to be fresh. The retired v2 pool needed two fresh feeds for XLM and one for USDC |
| The prices agree | The pool's price is within 200 basis points of every fresh feed |

The limit on the pool's own price dates from the retired v2 pool, whose operator's oracle published at least hourly. On the v2.1 pool it's never what stops credit: the oracle-aggregator returns no price at all once Reflector's is more than 15 minutes old, so an old price there reads as missing.

The recorded check on the v2.1 pool put its XLM price at 0.1092584 USD, 117 seconds old. Reflector's price was the same to the basis point and the same age, as it should be for the feed the pool reads, and RedStone's was 21 basis points away ([record](/records/gate-zero/G0.8.json)). On the retired v2 pool the same check found Reflector 72 basis points away and RedStone 63 ([record](/records/v2/gate-zero/G0.8.json)). Before a 0.5 USDC payment from credit on the official v2.1 pool, XLM was 54 basis points from RedStone and USDC 1 ([record](/records/payments/payment-from-credit.json)).

The review shows the result as a pill, "Prices agree within" the widest gap, or "Prices need a look", with each feed's gap beside it.

The check runs in the API, against one feed. The vault contract doesn't check prices, so a borrow you sign straight to the vault, without the API, skips it. Blend still refuses a borrow that would leave health below its minimum.

## How health is worked out

Health is your collateral's value over your debt's value, both at the pool's oracle prices and after the pool's factors:

- Collateral counts at its oracle value times the pool's collateral factor for XLM.
- Debt counts at its oracle value divided by the pool's liability factor for USDC.

With no debt there's no health figure, and nothing can be liquidated. Veltrin computes it with the pool's own rounding at every step, so a preview agrees with what the pool will accept.

Three numbers matter:

| Number | Value | Who enforces it |
| --- | --- | --- |
| The pool's minimum | 1.0000100 | Blend refuses any borrow or withdrawal that would leave you below it |
| Your floor | 1.25 unless you change it | The planner won't offer a plan that leaves you below it |
| Your health now | Shown on **Credit** and on each plan | Moves with the price of XLM and your debt |

Your credit is the most the pool would lend now while keeping health at your floor. The planner's borrow limit matched the pool's to the unit: on a passkey-owned vault the pool accepted, in a simulation that was never sent, a borrow of 1.8682722 USDC, 0.01 under the limit the planner worked out, and refused 1.8882722, 0.01 over, with `InvalidHf` ([record](/records/payments/credit-limit.json)).

Each plan on the review shows health before and after, and the **Credit** screen shows how far XLM can fall before health reaches your floor, if the debt stays the same. A 0.5 USDC payment from credit took health from 23.72 to 22.19, as reviewed ([record](/records/payments/payment-from-credit.json)).

A floor at or below the pool's minimum is refused with "minHealth must be above the pool's own minimum of 1.0000100".

## When credit is blocked

If any price check fails, plans that borrow can't be used, and the **Credit** screen shows **New credit is paused.** with each reason. The reasons name the asset first, for example "XLM: the pool's price is out of date".

| Reason | Means |
| --- | --- |
| "the pool's oracle has no price" | The oracle returned nothing for that asset |
| "the pool's oracle reports impossible decimals" | The oracle's price can't be read safely |
| "the pool's price is out of date" | It's over 15 minutes old |
| "no independent price is recent enough to compare" | RedStone has no fresh price. On the retired v2 pool, neither Reflector nor RedStone had one |
| "only 1 independent price is recent enough, and credit against it needs 2" | Only on the retired v2 pool, where collateral needed two fresh feeds and one was |
| "the pool's price is N basis points from RedStone" | RedStone's fresh price is more than 200 basis points away. On the retired v2 pool this could name Reflector too. |

If prices fail between your quote and your signature, the payment is refused with "prices changed since the quote, so this credit can't go ahead:" followed by the reasons. Nothing is sent. Ask for a new quote once prices agree again.

Other reasons a plan that borrows can't be used come from the pool or from your own settings:

- "borrowing is off", when the quote didn't allow credit
- "health would fall below your minimum"
- "debt would pass your limit", when you set a most you'll owe
- "the pool is not accepting new borrowing"
- "the pool has disabled borrowing for this asset"
- "the pool has too little left to lend"
- "the collateral is too small"
- "the collateral is below the pool's minimum"

Paying from cash and selling don't depend on the price check, so they still work while credit is paused. A sale still has to leave enough collateral for any debt you already have, or it's refused with "the remaining collateral would not cover the debt".

## Liquidation risk on Blend

Your collateral sits in a Blend pool, under Blend's rules. If XLM's price at the pool's oracle falls far enough, or your debt grows enough, health can drop below 1, and Blend can liquidate part of your collateral to cover the debt. Veltrin's floor only decides what the planner offers. It doesn't stop a price from falling.

Ways to keep room:

- Keep your floor well above the pool's minimum. The **Credit** screen shows how far XLM can fall before you reach it.
- Repay from cash, or let your [income rule](/docs/your-income-rule) repay a share of each payment you get.
- Add XLM. See [Add funds](/docs/add-funds).

The pool's price is Reflector's, read through an oracle-aggregator no key can change. A wrong price from Reflector could get the vault liquidated, and Veltrin's comparison with RedStone only runs before new credit. It can't protect a position that's already open.

Once health falls below 1.00, anyone can start a Blend liquidation. Until it ends, the pool refuses the vault's repayments, new collateral, withdrawals of XLM and borrowing, and the vault can't cancel it, so holding enough cash to clear the debt doesn't help by then. Withdrawing cash and paying from cash still work. After 500 ledgers anyone can remove an auction nobody filled. The app warns once health is under your floor, but only while someone is looking at it.

On this testnet pool nobody is set up to liquidate. Veltrin runs no liquidation bot, so a vault under 1 may just sit there owing.

[Repay and withdraw](/docs/repay-and-withdraw) covers paying debt down and taking collateral out.
