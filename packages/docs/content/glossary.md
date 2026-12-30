Plain definitions of the words you'll meet in Veltrin and in these docs, from A to Z. Words in bold are labels exactly as the app shows them.

## A

### Amoy

The name of Polygon's test network, which Veltrin uses as Polygon PoS Amoy. Gas there is paid in POL, and its USDC and POL are test assets with no value. See [Chains and testnet](/docs/chains-and-testnet).

### Attestation

Circle's signature on a CCTP message, saying the USDC was burned on one chain and can be minted on the other. Nothing can be minted without it. A receipt shows the moment it arrives as "Signed by Circle", and while it's on its way the state reads "Waiting for Circle". On an earlier demo vault's payout to Arbitrum on 28 Dec 2026, it arrived 5.5 seconds after the burn ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)).

## B

### Basis point

One hundredth of a percent. 10000 basis points is 100%. Your [income rule](/docs/glossary#income-rule) is set in basis points, and price gaps between feeds are measured in them.

### Blend

The lending protocol on Stellar that your vault borrows from. Your XLM is pledged in a Blend v2.1 pool in your vault's name, and the vault borrows USDC from the same pool. On testnet the pool, `CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM`, was deployed by Blend's official v2.1 factory and is backed by Blend's official testnet backstop. Vaults made earlier on 28 Dec 2026 used Veltrin's own deployment of Blend v2.1's contracts, `CDTNXULE…`, and vaults made before that a Blend v2 pool, `CAPBMXIQ…`. Both are retired, v2 because of [an exploit in August 2026](/docs/official-sources#why-v2-was-retired), and their vaults can still repay and withdraw there. See [Contracts](/docs/contracts#blend-v2-1-on-testnet) and [Prices and health](/docs/prices-and-health).

### Burn

The first half of a CCTP transfer. USDC is destroyed on the chain it leaves, and Circle signs an [attestation](/docs/glossary#attestation) so the same amount can be [minted](/docs/glossary#mint) on the other chain. A payout burns USDC on Stellar. An invoice payment burns it on Base, Arbitrum, Ethereum or Polygon. A receipt shows the burn's hash.

## C

### Cash

USDC held in your vault, shown as **Available cash** on **Home**. You add it with **Add USDC** on **Add funds**, and payments spend cash before credit. Cash doesn't include your [reserve](/docs/glossary#reserve).

### CCTP

Circle's Cross-Chain Transfer Protocol, version 2. It moves USDC between chains by [burning](/docs/glossary#burn) it on one and [minting](/docs/glossary#mint) it on the other after Circle's [attestation](/docs/glossary#attestation). Veltrin uses it for every payout and every invoice payment from Base, Arbitrum, Ethereum or Polygon. See [Chains and testnet](/docs/chains-and-testnet).

### Circle's fee

What Circle takes for a fast CCTP transfer. You see the most it can be as **Circle fee, at most** before you sign or pay. A 3.000000 USDC payout to Arbitrum on 28 Dec 2026 left the vault as 3.078861, so Circle's fee was 0.078861 ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json)). See [Fees](/docs/fees).

### Collateral

What you pledge so you can borrow. In Veltrin it's XLM, held in the [Blend](/docs/glossary#blend) pool in your vault's name. You add it with **Add XLM** on **Add funds**. It stays yours, and you can take it back while your [health](/docs/glossary#health) allows and the pool has enough XLM that others haven't borrowed.

### Collection

The address on Stellar that one invoice is paid into, also called the invoice address. Each invoice gets its own, deployed by your vault when you tap **Open it**. It can only hand what it holds to the vault that made it. Checkout shows it under **Pays into**. See [Get paid with an invoice](/docs/get-paid-with-an-invoice).

### Credit

How much more USDC your vault can borrow against its collateral while keeping your health above your floor. **Overview** shows it as **Available credit**. See [Fund a payment](/docs/fund-a-payment).

## D

### Debt

The USDC your vault owes the Blend pool, plus the interest on it. **Overview** shows it as **Total debt**, with its yearly rate. Your income rule repays it from each payment you get, and you can repay from cash at any time. See [Repay and withdraw](/docs/repay-and-withdraw).

### Demo payer

A testnet Base key held by Veltrin's API that pays checkout invoices, so you can see a payment land and split without a Base wallet of your own. It pays from Base Sepolia only, at most 5 USDC a payment, 5 USDC a day to any one vault and 30 USDC a day in total. It's one of the API's two keys, beside the fee account's, and neither can move a vault's money. On checkout its card is "No Base wallet? Use the demo payer". See [Get paid with an invoice](/docs/get-paid-with-an-invoice).

### Demo vault

A vault funded on testnet that anyone can watch at [/demo](/demo), with no wallet. Its address is `CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X`, and it was created on 28 Dec 2026 on the pool from Blend's official v2.1 factory ([record](/records/deploy/vault-c8738cdd856c-CAIETK7V.json)). The earlier demo vaults, `CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX` on the self-deployed v2.1 pool and `CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6` on the Blend v2 pool, both retired, have been emptied. It's watch-only. Only its owner can sign for it. See [Getting started](/docs/getting-started#watch-the-demo-vault).

## F

### Forwarder

Circle's service that mints a CCTP transfer on the destination chain for you. Every payout asks it to deliver the mint, and if it hasn't within two minutes, Veltrin's worker does it instead. It doesn't deliver to Stellar, so an invoice payment is minted by Veltrin's worker, which calls `mint_and_forward` on Circle's CctpForwarder contract there. Anyone holding Circle's attestation can make the same call. See [Self-relay](/docs/glossary#self-relay).

## H

### Health

A number for how safe your borrowing is: what your collateral is worth to the pool, weighed by the pool's own factors, against what you owe. Higher is safer. The pool refuses any borrow that would take it below 1.00001, and a recorded run hit that limit to within 0.01 USDC ([record](/records/payments/credit-limit.json)). Veltrin keeps payments from credit above a floor you set, 1.25 unless you change it. **Credit** shows your health against your floor, and how far XLM could fall before you reach it. See [Prices and health](/docs/prices-and-health).

## I

### Income rule

The rule your vault applies to every payment you get. A share in basis points repays your debt, a share goes to your reserve, and the rest is released to your Stellar wallet. A cap limits how much one invoice can repay, and repayment never takes more than you owe. You set it on **Rules**. See [Your income rule](/docs/your-income-rule).

### Invoice

A request for a fixed amount of USDC, with a title and an optional due date. Each one has its own [collection](/docs/glossary#collection) address and a checkout link you share. Invoices export as PDF and CSV. See [Get paid with an invoice](/docs/get-paid-with-an-invoice).

## M

### Made outside the app

A label on activity the app didn't make: a payout the owner signed some other way, straight to the vault, or a call the vault refused. The worker follows those payouts to their mint like any other. An earlier demo vault's activity lists one of each, and the deployed API showed both 11.4 seconds after the refusal landed ([record](/records/activity/outside-app-c8738cdd856c.json)). See [Receipts and activity](/docs/receipts-and-activity).

### Mint

The second half of a CCTP transfer. After Circle's [attestation](/docs/glossary#attestation), new USDC is created on the destination chain at the address the [burn](/docs/glossary#burn) named. A receipt shows the mint's hash on that chain's explorer.

## P

### Payout

A payment from your vault to an EVM address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy. The vault covers it by the [plan](/docs/glossary#plan) you pick and burns the USDC through CCTP in one Stellar transaction. In the app it starts on **Pay**. See [Pay someone](/docs/pay-someone).

### Plan

One way to cover a payout. A quote prices each of them: **All from cash**, **Cash first, then credit**, **Borrow against what you hold**, **Sell some of what you hold** and **Sell half, borrow half**. Each shows what it sells and borrows and your debt and health after it, and one that can't be used says why. See [Fund a payment](/docs/fund-a-payment).

## Q

### Quote

Veltrin's price for one payout, worked out from your vault's cash, its Blend position and the pool's prices, with every [plan](/docs/glossary#plan) the vault could pay it by. A quote never moves money. It's good for two minutes and can be paid once. See [Pay someone](/docs/pay-someone).

## R

### Receipt

The record of one payment, in or out. It shows the hash on Stellar and on the other chain, what was sent, what arrived, Circle's fee, each state the transfer went through and, for income, how your rule split it. Anyone with its link can open it, and anyone who knows the vault's address can list the vault's receipts through the API. See [Receipts and activity](/docs/receipts-and-activity).

### RedStone

A price feed on Stellar, run apart from the pool's own. The Blend v2.1 pool's oracle reads [Reflector](/docs/glossary#reflector), so RedStone is the one feed the API checks the pool's price against before it lets a payment borrow. The vault contract doesn't check it, so a borrow signed straight to the vault skips it. See [Prices and health](/docs/prices-and-health).

### Reflector

A price feed on Stellar. Veltrin's deployment of Blend's oracle-aggregator, which prices the Blend v2.1 pool, reads Reflector's USD feed, so on that pool Reflector is the pool's own price and [RedStone](/docs/glossary#redstone) is the second opinion. On 28 Dec 2026 the pool's XLM price matched Reflector's to the basis point, and RedStone's was 21 basis points away ([record](/records/gate-zero/G0.8.json)). The API checked the retired v2 pool, whose operator ran its own oracle, against both Reflector and RedStone.

### Refusal

A call that didn't go through, in the app or on chain. The API refuses a request with a sentence saying why, such as "The quote has expired. Ask for a new one". The vault refuses a call that breaks its rules, and the transaction fails on Stellar with nothing changed. Each vault error a call can reach without changing the vault was sent to testnet as a real transaction, and each one failed with the vault's cash, reserve and rule unchanged ([record](/records/refusals/vault-c8738cdd856c.json)). **Activity** lists refused calls on your vault. See [What happens when something fails](/docs/when-something-fails).

### Reserve

USDC your income rule sets aside from each payment, kept in the vault apart from your cash. **Overview** shows it under **Available cash**. You move it back to cash with **Move reserve to cash** on **Credit**. See [Repay and withdraw](/docs/repay-and-withdraw).

## S

### Schedule

A payout to the same recipient that falls due every 1, 7, 14 or 30 days, up to a total you set. On a vault your Stellar account owns, each run waits for your signature. On a passkey account's vault, you sign once and Veltrin's [scheduler key](/docs/glossary#scheduler-key) pays each run. A run is paid once or skipped, never late or twice. See [Scheduled payments](/docs/scheduled-payments).

### Scheduler key

A testnet key Veltrin's worker holds. On a passkey account that added a rule for it, it repays debt from the vault's cash once a day up to a cap, or pays a schedule's runs to one recipient, with no signature from the owner per run. It can do nothing for a vault without such a rule. See [Security](/docs/security#the-scheduler-key).

### Self-relay

When Veltrin's worker mints a payout on the destination chain itself, because Circle's [forwarder](/docs/glossary#forwarder) hasn't delivered it within two minutes. It pays the gas in USDC through Circle's paymaster, so it holds no ETH. For a payout [made outside the app](/docs/glossary#made-outside-the-app), it does this only from 1 USDC and at most 5 times a vault in any 24 hours. Anyone holding Circle's attestation can still finish the rest. In a recorded run the worker was killed during a self-relay, retried the same message, and the payout landed once ([record](/records/settlement/out-own-relay-crash.json)). Self-relay has a recorded run on [Base Sepolia](/records/settlement/out-own-relay-crash.json) and [Arbitrum Sepolia](/records/chains/arbitrum-sepolia-fallback-mint-c8738cdd856c.json), both with Circle's forwarding off, so neither shows the two-minute wait. [/limits](/limits) has its status on each chain.

### Sepolia

The name of the test networks for Ethereum, Base and Arbitrum that Veltrin uses: Ethereum Sepolia, Base Sepolia and Arbitrum Sepolia. Their USDC and ETH are test assets with no value. See [Chains and testnet](/docs/chains-and-testnet).

### Soroswap

The exchange on Stellar where your vault sells XLM for USDC, through its router and its XLM and USDC pair. The quote sets a minimum 1% under the price it quoted, and the vault refuses a sale that returns less. See [Fund a payment](/docs/fund-a-payment).

### Split

What your [income rule](/docs/glossary#income-rule) does when a payment lands: part repays debt, part goes to the reserve, and the rest goes to you. A finished income shows "Split" in activity. The demo vault's 2 USDC invoice from Base split 1.000131 to debt, 0.4000524 to the reserve and 0.6000786 to the owner ([record](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)).

### Stellar

The blockchain your vault lives on. Veltrin uses Stellar testnet. Your vault and each invoice's address are Soroban contracts there, and your wallet signs Stellar transactions.

### Stranger account

A Stellar account that isn't a vault's owner, used in Veltrin's test runs to show what the vault refuses. When it tried `withdraw_cash` on an earlier demo vault, the call failed on chain in [`2f7993f5`](https://stellar.expert/explorer/testnet/tx/2f7993f523e4f398e4aca6e18a273b6f5c2a49594641dfb43a86ac83af519a07) ([record](/records/activity/outside-app-c8738cdd856c.json)).

## T

### Testnet

A public network that works like the real one but carries assets with no value. Veltrin runs only on testnets, Stellar testnet with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy, so no real money moves. See [Chains and testnet](/docs/chains-and-testnet).

## U

### USDC

Circle's dollar stablecoin. It's what your vault holds as cash, what it borrows, and what every payout and invoice pays in. Veltrin uses Circle's testnet USDC on each chain. Stellar counts it with seven decimals and the EVM chains with six.

## V

### Vault

Your Soroban contract on Stellar. It holds your XLM collateral and USDC cash, owns its position in the Blend pool, and pays out, gets paid and splits income by your rule. Only its owner can move money out of it, your Stellar account or your passkey account, with any rules that account added. Each account has one on the current code. See [Open a vault](/docs/open-a-vault).

## W

### Worker

Veltrin's settlement worker. It follows every transfer through its states, from the burn to the mint and, for income, the split. It mints each invoice payment on Stellar, mints a payout itself when Circle's forwarder doesn't, and it checks invoice addresses once a minute for USDC to split. It saves each Stellar hash before it sends, so a replacement carries on after a crash. It can't move a vault's money, except where a passkey account's rule lets its [scheduler key](/docs/glossary#scheduler-key) repay debt or pay a schedule. See [Security](/docs/security#what-the-worker-can-and-cant-do).

## X

### XLM

Stellar's own asset, also called lumens. Your Stellar account pays network fees in it, and your vault holds it as collateral. Veltrin can sell some of it on Soroswap to cover a payout. **Overview** shows how much you hold and what it's worth.
