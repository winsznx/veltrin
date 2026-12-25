Every payment comes out of your vault, and there's more than one way to cover it. The vault can spend its cash, sell some of your XLM on Soroswap, borrow USDC from the Blend pool against your XLM, or mix those. When you ask for a quote, Veltrin works out all five plans against your vault as it stands, marks the one that fits your preference, and shows why any plan can't be used.

Whichever plan you pick, you sign once. The sale, the borrow and the burn happen in the same Stellar transaction, so either all of it happens or none of it does.

## The five plans

Every plan covers the same total, which is what the recipient gets plus Circle's fee at most. The review screen lists them in this order under **Pay with**, each with a line saying what it does and its debt and health after.

| Plan on screen | API name | What the vault does |
| --- | --- | --- |
| **All from cash** | `cash` | Spends cash for the whole payment. Nothing is sold or borrowed. |
| **Cash first, then credit** | `cash_and_credit` | Spends the cash you can spare and borrows the rest. It only applies when that cash covers part of the payment but not all of it. |
| **Borrow against what you hold** | `credit` | Borrows the whole payment and leaves your cash and XLM where they are. |
| **Sell some of what you hold** | `sell` | Sells XLM for the whole payment. Nothing is borrowed. |
| **Sell half, borrow half** | `sell_and_credit` | Borrows half the payment and sells XLM for the other half. |

"The cash you can spare" is your cash less what you set in **Keep back in cash**. The line under each plan says what it costs you. All from cash reads like "2.07 from cash, no new debt". A sale names how much XLM it sells, about how much USDC that brings, what the sale costs against the oracle price, and how much XLM you keep. A plan that borrows names the debt it adds, and the mix adds "plus interest on the loan".

## A real quote, five ways

On 25 Dec 2026, the demo vault was asked for one payment of 2 USDC to Arbitrum Sepolia. With Circle's fee at most of 0.0798870, every plan had to cover 2.0798870 USDC. The vault held 34.9441560 USDC of cash, 989.5225169 XLM and 20.8451683 USDC of debt, at a health of 5.4689437 ([record](/records/payments/three-plans-c8738cdd856c.json)).

| Plan | Could it be used | What it would do | Health after |
| --- | --- | --- | --- |
| **All from cash** | Yes, and recommended | Spend 2.0798870 of cash | 5.4689437 |
| **Cash first, then credit** | No, "Cash covers it alone" | Nothing to borrow, so the same as all from cash | 5.4689437 |
| **Borrow against what you hold** | Yes | Borrow 2.0798870, at an estimated 0.0000050 a day | 4.9727710 |
| **Sell some of what you hold** | Yes | Sell 4.6997997 XLM for about 2.1006859 | 5.4429686 |
| **Sell half, borrow half** | Yes | Sell 2.3498971 XLM and borrow 1.0399435 | 5.1966983 |

The owner picked the mix. The recipient got 2.000000 USDC, debt went from 20.8451683 to 21.8851119, and the payment settled 11.6 seconds after it was recorded. Cash went up, from 34.9441560 to 34.9545555, because the sale brought in 0.0103995 more than the payment needed and that stayed in the vault. [How a sale is sized](#how-a-sale-is-sized) explains why.

## How the recommendation is picked

**Prefer**, in **Funding options**, sets the order the quote tries the plans in. The first one that can be used gets the **Recommended** badge and starts selected. The list on screen always keeps the same order, whatever you prefer.

| Prefer | The order it tries |
| --- | --- |
| **Lowest cost** | All from cash, Cash first then credit, Borrow against what you hold, Sell half borrow half, Sell some of what you hold |
| **Keep cash** | Borrow against what you hold, Sell half borrow half, Sell some of what you hold, Cash first then credit, All from cash |
| **No new debt** | All from cash, Sell some of what you hold |
| **Keep what I hold** | All from cash, Cash first then credit, Borrow against what you hold |

**Lowest cost** spends cash before borrowing, since cash carries no interest. **Keep cash** borrows first and leaves cash where it is.

**Keep what I hold** does more than reorder. It turns selling off, so both sale plans show "Selling is off". **No new debt** only changes the recommendation. The plans that borrow can still be picked by hand while **Pay from credit when cash runs short** is on, so turn that off if you never want to borrow.

If none of the plans in your order can be used, no plan is marked **Recommended**, and the screen selects the first plan in the list that can be. A plan that can't be used shows **Can't be used** and the first reason why, and you can't select it. If no plan works, the screen says "The vault can't pay this right now." with every reason.

## Choose your funding options

Tap **Funding options** on the payment form to open them. The closed panel sums them up in a line such as "Credit allowed, lowest cost, floor 1.25".

- **Pay from credit when cash runs short**, "Borrows USDC against your collateral in the Blend pool." It's on when the form opens. With it off, the summary reads "Cash only", and every plan that borrows shows "Borrowing is off". Veltrin's API keeps borrowing off unless a request asks for it, so a quote made through the API without it can't borrow. See [API](/docs/api).
- **Prefer** sets the recommendation, as above.
- **Keep back in cash**, in USDC, is cash the vault must still hold after paying. It starts at 0. A plan that would leave less shows "It would dip into the cash you keep back". If it isn't a number, the form says "Use a number like 0 or 10."
- **Health floor**, "Never below", is the lowest health a plan that borrows or sells may leave you at. It starts at 1.25. It must be above the pool's own limit, or the form says "The floor has to be above the pool's own 1.00001." If it isn't a number, it says "Use a number like 1.25."

A scheduled payment sets these for you. One that you didn't allow to borrow is quoted from cash with selling off. See [Scheduled payments](/docs/scheduled-payments).

## Why a plan can't be used

These are the reasons a plan shows, as the line under it reads. The banner over the plans lists the same reasons one after another, starting in small letters.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Cash covers it alone" | Cash first, then credit has nothing to borrow, because your spare cash covers the whole payment. | Use **All from cash**. |
| "There is no cash to put towards it" | Cash first, then credit has no spare cash to start with. | Use **Borrow against what you hold**, or [add USDC](/docs/add-funds#add-usdc-as-cash). |
| "The vault does not hold enough cash" | The plan's cash part is more than the vault's cash. | Add USDC, or pick a plan that borrows or sells. |
| "It would dip into the cash you keep back" | Paying would leave less cash than **Keep back in cash**. | Lower it, or pick a plan that spends no cash. |
| "Borrowing is off" | **Pay from credit when cash runs short** is off. | Turn it on, or use a plan that doesn't borrow. |
| "Selling is off" | **Prefer** is set to **Keep what I hold**. | Pick another **Prefer** option to allow a sale. |
| "This vault can't sell its collateral" | Your vault runs older code that can't sell, or there's no pair to sell into. | Use a plan that borrows. |
| "The market is too thin to sell that much" | The Soroswap pair doesn't hold enough USDC to return that much. | Pay less, or use a plan that borrows. |
| "The vault holds less collateral than that" | The sale needs more XLM than the vault has pledged. | [Add XLM](/docs/add-funds#add-xlm-as-collateral), or borrow instead. |
| "The remaining collateral would not cover the debt" | Selling that much XLM would take health under the pool's own limit. | Sell less by borrowing part, or repay some debt first. |
| "The pool has too little left to pay out that collateral" | The pool can't release that much XLM right now. | Try a plan that borrows, or try later. |
| "Health would fall below your minimum" | After this plan, health would be under your **Health floor**. | Pay less, add XLM, or lower the floor. |
| "The collateral is too small" | The borrow would take health under the pool's own limit of 1.00001. | Add XLM, or borrow less. |
| "The collateral is below the pool's minimum" | The pool needs more collateral before it lends at all. | Add XLM. |
| "The pool has too little left to lend" | The pool is close to fully lent out. | Use cash or a sale, or try later. |
| "The pool is not accepting new borrowing" | The pool's status doesn't allow new borrowing. | Use cash or a sale. |
| "The pool has disabled borrowing for this asset" | The pool doesn't lend USDC right now. | Use cash or a sale. |
| "Debt would pass your limit" | The quote set a most-debt limit, which only the API takes, and this plan goes over it. | Raise the limit or borrow less. |
| A reason that starts with "XLM:" or "USDC:" | A price check failed, so new credit is paused. | See [Price checks before credit](#price-checks-before-credit). |

The pool checks a borrow against its own limit as well. When the planner's borrowing limit for one vault was 220.5656299 USDC, the pool accepted a borrow 0.01 under it and refused one 0.01 over it with `InvalidHf` ([record](/records/payments/credit-limit.json)).

## How a sale is sized

A sale goes through the Soroswap router to its XLM and Circle USDC pair, and the vault makes the call itself. The pair keeps 0.3% of what's sold as its fee.

- The quote sells enough XLM to bring in 1% more USDC than the plan needs, at the pair's reserves when you quote. That 1% is room for the price to move before the ledger runs the sale.
- The vault refuses the sale if it would bring in less than the plan needs. Then the whole transaction fails, and nothing is sold, borrowed or sent.
- Whatever the sale brings in above what the plan needs stays in the vault as cash.

You can see that last part on chain. A payment to Arbitrum on 25 Dec 2026 sold 3.4799848 XLM. The plan needed 1.5400745 USDC from the sale and got 1.5554753 ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)). The next payment's record starts with the vault holding 0.0154008 USDC of cash, which is the difference ([record](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json)).

The line under a sale says what it gives up against the pool's oracle price, the pair's fee and the price impact together, as "costs" an amount "in fees and price impact". When the pair pays more than the oracle price, it says the amount is "better than the oracle price" instead. In the quote above, the sale of 4.6997997 XLM came out 1.5369050 USDC better than the oracle price ([record](/records/payments/three-plans-c8738cdd856c.json)). A sale counts toward your health floor too, because it takes collateral out.

## Price checks before credit

Your health is worked out from the Blend pool's oracle price. That oracle is run by the pool's operator, a third party ([official sources](/docs/official-sources)), so before Veltrin lends against it, it checks the price against two independent feeds, Reflector and RedStone. New credit pauses when any of these is true.

- The pool's price is more than two hours old.
- A fresh independent price is more than 200 basis points, 2%, away from the pool's.
- XLM has fewer than two fresh independent prices, or USDC has none.

Reflector counts as fresh for three of its publishing rounds. RedStone counts as fresh for two hours for XLM and a day for USDC, since it publishes when a price moves and a quiet stablecoin can go hours without one.

On the review screen, the price check reads "Prices agree within" the largest gap, or "Prices need a look". A failed check shows on every plan that borrows, in words like "XLM: the pool's price is out of date", "XLM: only 1 independent price is recent enough, and credit against it needs 2", or "XLM: the pool's price is" a number "basis points from Reflector". Plans that don't borrow aren't affected.

The check runs twice. Once for the quote, and again right before Veltrin sends a payment that borrows, since the vault contract doesn't check prices itself. If it fails the second time, the payment is refused with "Prices changed since the quote, so this credit can't go ahead:" and the reasons, and nothing is sent. For a 0.5 USDC payment from credit, the quote showed XLM's price 68 basis points from Reflector and 26 from RedStone, with the pool's price 3,038 seconds old, and credit went ahead ([record](/records/payments/payment-from-credit.json)). [Prices and health](/docs/prices-and-health) covers health and the pool's oracle in full.

> A payout you sign straight to the vault contract, outside the app, skips these checks. The pool still refuses a borrow that would take health under its own limit. See [Security](/docs/security).

## The two-minute quote

A quote holds for two minutes. The note under **Sign and pay** counts down, "Quote held for" the time left, then "Nothing moves until you sign." When you tap **Sign and pay**, the API builds the one transaction for your plan, and that transaction carries the quote's end as its own time limit. A signed transaction can't land after the quote runs out.

- Building the transaction fixes the quote to that plan. The plans lock, and a different plan needs a new quote.
- A quote pays once. A second payment of the same quote is refused with "This quote has already been paid or has expired" ([record](/records/payments/payment-from-credit.json)).
- When time runs out, the screen says "This quote expired." with **Get a new quote**, which keeps the recipient, amount, chain and options. The note reads "Quote expired. Get a new one above."

## One signature, one transaction

Each plan becomes one call on your vault.

| Plan | Vault call |
| --- | --- |
| All from cash | `pay_out` |
| Cash first, then credit, or Borrow against what you hold | `borrow_and_pay_out` |
| Sell some of what you hold, or Sell half, borrow half | `sell_and_pay_out` |

Your wallet shows that one call before you sign. The vault sells, borrows and burns the USDC through Circle in the same invocation. If any step fails, the transaction fails as a whole, so nothing is sold, borrowed or sent.

The payment to Arbitrum on 25 Dec 2026 sold 3.4799848 XLM, borrowed 1.5400745 USDC and burned 3.0801490 USDC in one transaction, [`4703e422`](https://stellar.expert/explorer/testnet/tx/4703e42250cc4ed32e680c07753106a1e4ee3581873fb0e731d1ebdeb7d479a7) ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)). In a gate run where the burn failed, [`a9daa222`](https://stellar.expert/explorer/testnet/tx/a9daa22265521c8b70119cdebec044c3900dd3e014d9be35532cdaf6afd93d16), the vault's debt and cash were the same afterwards as before ([record](/records/gate-zero/G0.6.json)).

After you sign, the API checks that what comes back is exactly the transaction it built and that your vault's owner account signed it. Then it sends it. [Pay someone](/docs/pay-someone#follow-the-payment) follows the payment from there.

## Interest on what you borrow

USDC you borrow accrues interest at the Blend pool's variable rate, which moves with how much of the pool is lent out. The quote shows the rate after your borrow and what the new debt would cost a day if nothing changed. In the quote above, borrowing 2.0798870 USDC at a yearly rate of 0.0008723, about 0.09%, came to an estimated 0.0000050 USDC a day ([record](/records/payments/three-plans-c8738cdd856c.json)).

Your income rule repays debt from each payment you get, and you can repay from cash at any time. See [Your income rule](/docs/your-income-rule) and [Repay and withdraw](/docs/repay-and-withdraw).
