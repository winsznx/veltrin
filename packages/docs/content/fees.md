Veltrin doesn't charge a fee of its own. The vault burns what you pay out and divides what you're paid by your rule, and nothing in between goes to Veltrin. What a payment can carry is the Stellar network's fee, Circle's CCTP fee, Soroswap's swap fee when you sell, and Blend's interest when you borrow.

This page lists each one, who takes it, what the recorded testnet runs paid, and where you see it before you sign.

## Fees at a glance

| Fee | When | Who takes it | Recorded on testnet | Where you see it before signing |
| --- | --- | --- | --- | --- |
| Stellar network fee | Every transaction you sign | The Stellar network, paid in XLM by your account | 0.0016511 to 0.0185101 XLM for a payout | In the transaction your wallet asks you to sign |
| Circle's forwarding fee | Every payout | Circle | 0.052733 USDC to Base, 0.080149 to Arbitrum, 0.096741 to Ethereum, 0.051710 to Polygon | **Circle fee, at most** and **Leaves the vault** on the review |
| Circle's fast transfer fee | An invoice paid at fast finality, which checkout uses from Base, Arbitrum and Ethereum | Circle | 0.000130 USDC on 1 USDC from Base | **Circle fee, at most** at checkout |
| Payer's gas | An invoice paid from checkout | The payer's EVM chain, paid in ETH, or POL on Polygon PoS Amoy | Set by the chain | The payer's own wallet |
| Soroswap's swap fee | A plan that sells XLM | The Soroswap pair | 0.3% of what's sold | The plan's line on the review, with the sale's cost |
| Blend interest | While you owe | The Blend pool | 0.0033445 a year on the v2.1 pool in the recorded quote | **Interest** and **Debt after** on the review |

The worker's own gas, for relaying a mint or calling `allocate`, comes from the worker's keys and isn't charged to you.

## Stellar network fee

Every Stellar transaction pays a fee in XLM, set by the network from the resources the call uses. Your account pays it for each vault change you sign: creating the vault, depositing, paying out, repaying, setting your rule. The API builds each transaction with Stellar's base fee plus the resource fee it simulated, so the fee is fixed in the transaction before you sign it.

The recorded payouts against the demo vault paid:

- 0.0016511 XLM for a payout from cash, in [`d89e465f`](https://stellar.expert/explorer/testnet/tx/d89e465fa8028ec97cdbd6f53cd915abd9181ceeac7774a2d1af1516165c9d46) ([record](/records/activity/outside-app-c8738cdd856c.json))
- 0.0036815 XLM for a payout that sold XLM, in [`fd0806f8`](https://stellar.expert/explorer/testnet/tx/fd0806f82edc93a8e44b6002fc75003eafb2b16de34c517847ad2acb4ae75d3d) ([record](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json))
- 0.0045336 XLM for a payout that sold half and borrowed half, in [`dd49f3a8`](https://stellar.expert/explorer/testnet/tx/dd49f3a8a87fa037dfa008cdd529ebdd5154b1da9836e69e62dc0f64e5f9d954) ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json))

A call that creates new ledger entries costs more. The demo vault's first deposit into the pool paid 0.1011588 XLM in [`a51eea69`](https://stellar.expert/explorer/testnet/tx/a51eea69bff819c097006fb0582d93a3ffea68b484dc187f71615a4c36f7557b) ([record](/records/gate-zero/G0.2.json)).

A transaction that fails on chain still pays its network fee. The failed burn in [`3bd0ef21`](https://stellar.expert/explorer/testnet/tx/3bd0ef21abe5f005cfb5aee9cf7c292bf90daf58d0d9de0670fd6a3f2dd18ba1) paid 0.0019744 XLM and changed nothing else ([record](/records/gate-zero/G0.6.json)).

The review screen doesn't list the network fee. It's part of the transaction your wallet shows you.

## Circle's fee on a payout

Every payout asks Circle's forwarding service to submit the mint on the destination chain, and Circle charges for that. When you ask for a quote, the API reads Circle's highest forwarding fee for that route and adds it on top of what you're sending. The amount you type is what the recipient gets.

On the review, **Circle fee, at most** is that fee and **Leaves the vault** is the amount plus the fee. The vault burns the total, and the burn names the fee as the most Circle may keep. Circle can charge less, and then the recipient gets a little more. In each payout below, Circle kept the full fee.

| Payout | Sent | Arrived | Circle kept | Record |
| --- | --- | --- | --- | --- |
| To Base Sepolia | 1.052733 | 1.000000 | 0.052733 | [run](/records/activity/outside-app-c8738cdd856c.json) |
| To Arbitrum Sepolia | 3.078861 | 3.000000 | 0.078861 | [run](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json) |
| To Ethereum Sepolia | 3.096741 | 3.000000 | 0.096741 | [run](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json) |
| To Polygon PoS Amoy | 3.051539 | 3.000000 | 0.051539 | [run](/records/chains/polygon-amoy-payout-c8738cdd856c.json) |

The mints are [`0x4431da93`](https://sepolia.basescan.org/tx/0x4431da93118a2235614b37d2e78ba74ac7395a3a5c68f60e9c37cb523b8531d6) on Base, [`0xb808bd7d`](https://sepolia.arbiscan.io/tx/0xb808bd7d6b4a4a1e9f3386de5f5e269bcedf19e379f5e840d0700d914ea13ba2) on Arbitrum, [`0x917f5437`](https://sepolia.etherscan.io/tx/0x917f54374ee50889b7e5eb157a49927b948c9348dfe9eea28b46476dd21a8227) on Ethereum and [`0xcda63023`](https://amoy.polygonscan.com/tx/0xcda630231e5e84cbf24069aca3a1843bed0ee89b885810c3bd0adc141645874c) on Polygon.

Circle's fee changes with the route and over time, so the quote is the only figure that counts for your payment. A quote lasts two minutes.

## Circle's fee on an invoice

An invoice payer sends USDC from Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy through CCTP to the invoice's address on Stellar. From Base, Arbitrum and Ethereum, checkout sends at fast finality, which settles in seconds for a fee Circle quotes in basis points. Standard finality has no Circle fee but takes minutes there. Polygon has standard finality only, which settles in seconds with no fee.

- Fast. 1.000000 USDC from Base arrived as 0.9998700, so Circle kept 0.000130 ([record](/records/gate-zero/G0.4-fast.json)).
- Standard from Polygon. 1.000000 USDC from Polygon PoS Amoy arrived as 1.0000000, so Circle kept nothing ([record](/records/chains/polygon-amoy-income-c8738cdd856c.json)).
- Standard. 1.000000 USDC from Base arrived whole, with no fee, after Circle took 17 minutes 42 seconds to attest ([record](/records/gate-zero/G0.4-standard.json)).

Checkout adds Circle's fee on top, so the invoice arrives whole. It allows up to twice the quoted fee, in case it moves before the burn, and shows that as **Circle fee, at most**. Whatever Circle doesn't take lands in the vault with the payment and is divided by your rule. A 2 USDC demo invoice from Base arrived as 2.0002620 and was split from that ([record](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)).

The payer also pays a little gas on their own chain, in ETH or in POL on Polygon PoS Amoy, for two transactions: one allows Circle to move the amount, the next sends it.

## Soroswap's fee and slippage when you sell

A plan that sells XLM swaps it for USDC through Soroswap's router, on its XLM and Circle USDC pair. The pair takes 0.3% of what's sold, and the price moves against a larger sale as it uses up the pair's reserves.

The planner reads the pair's reserves and sizes the sale to return 1% more than the payment needs. The vault refuses the swap if it returns less than the payment needs, so a price that moves more than that before your transaction runs fails the whole payment and nothing is sold. Anything over what's needed stays in the vault as cash. A sale of 6.9974992 XLM had a minimum of 3.0967410 USDC and returned 3.1277085, so 0.0309675 stayed as cash ([record](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json)).

The plan's line on the review shows what the sale gives up against the Blend pool's oracle price, for example "costs 0.05 in fees and price impact". When the pair pays more than the oracle's price, it says "better than the oracle price" instead. On testnet the two prices can be far apart. In one recorded quote, selling 5.5722887 XLM was expected to return 2.0997557 USDC, 1.4891396 more than the oracle valued it at ([record](/records/payments/three-plans-c8738cdd856c.json)).

No sale is refused for its cost alone. You see it and can pick another plan.

## Blend interest when you borrow

Borrowing takes USDC from the Blend pool, and the debt grows at the pool's variable rate until it's repaid. The rate moves with how much of the pool is lent out, so it isn't fixed.

Each plan shows the rate after its borrow and an estimate of the new borrowing's cost per day if nothing changes, under **Interest** on the review, with **Debt after** below it. In the recorded three-plans quote, borrowing 2.0789660 USDC put the pool's rate at 0.0048238 a year, and that borrowing was estimated at 0.0000275 USDC a day ([record](/records/payments/three-plans-c8738cdd856c.json)). The **Credit** screen shows what you owe and the current yearly rate.

Your income rule repays debt from each payment you get, and you can repay from cash at any time. See [Repay and withdraw](/docs/repay-and-withdraw).

## What isn't a fee

- Veltrin takes nothing from a payout, a sale, a borrow or an incoming payment.
- The reserve your rule keeps back stays in your vault. You can turn it back into cash.
- The worker pays its own gas when it relays a mint on an EVM chain, in USDC through Circle's paymaster, and its own Stellar fee when it submits a mint on Stellar or calls `allocate`.

[Fund a payment](/docs/fund-a-payment) explains how the planner picks between cash, a sale and credit.
