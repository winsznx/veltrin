Your vault lives on Stellar. It pays out in USDC on Base, Arbitrum, Ethereum or Polygon, and it gets paid from the same four, with Circle's CCTP V2 carrying the USDC between chains. This page lists which chain does what, the recorded transfer behind each one, and what testnet means for the money you see.

All of it runs on test networks: Stellar testnet, Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. No real money moves, and nothing in Veltrin holds real money.

## What testnet means for you

Testnets are public networks that work like the real ones but carry assets with no value. The XLM, USDC, ETH and POL you use there come from faucets, which hand them out for free. The demo vault was funded with test assets claimed from public faucets.

- Every transaction is real on its testnet. You can look up each hash on a public explorer: [stellar.expert](https://stellar.expert/explorer/testnet) for Stellar testnet, [sepolia.basescan.org](https://sepolia.basescan.org), [sepolia.arbiscan.io](https://sepolia.arbiscan.io), [sepolia.etherscan.io](https://sepolia.etherscan.io) and [amoy.polygonscan.com](https://amoy.polygonscan.com) for the EVM chains.
- Mainnet is off. The top bar of the app always shows "Stellar testnet", and **Settings** says "Mainnet is off, and no setting here turns it on."
- Veltrin signs on testnet only. If your Stellar wallet says it's set to another network, the app says "Your wallet is set to another network. Switch it to Testnet and sign again." and doesn't use it. [Six wallets don't say](/docs/getting-started#before-you-connect). A signature one of them makes for another network is refused, and nothing is sent.
- Contracts on Stellar pay rent to stay on the ledger. Veltrin pays it ahead on testnet and records each extension ([record](/records/rent/extend-2026-12-24T1743Z.json)).
- Testnets don't last. Stellar resets its testnet from time to time, which deletes every account, contract and transaction on it, and Ethereum's test networks get retired. After a Stellar reset, vaults, invoices and the demo would have to be made again, and the recorded hashes would no longer open.

Never send real assets to any address you see in Veltrin. Every address on this site is on a testnet, and the same address on a mainnet may belong to no one, or to someone else.

## Which chains do what

Veltrin offers a direction on a chain only once a real transfer on it is on record. The pay screen, checkout, receipts and the landing all read the same list, so a chain without a recorded transfer doesn't show up anywhere.

| Chain | Pay someone there | Get paid from there | Record |
| --- | --- | --- | --- |
| Stellar testnet | Your vault lives here. Payouts leave from here. | Yes, as a direct USDC transfer to an invoice's address | [income](/records/payments/stellar-transfer-c8738cdd856c.json) |
| Base Sepolia | Yes | Yes | [payout](/records/gate-zero/G0.3.json), [income](/records/gate-zero/G0.4-fast.json) |
| Arbitrum Sepolia | Yes | Yes | [payout](/records/chains/arbitrum-sepolia-payout.json), [income](/records/chains/arbitrum-sepolia-income.json) |
| Ethereum Sepolia | Yes | Yes | [payout](/records/chains/ethereum-sepolia-payout.json), [income](/records/chains/ethereum-sepolia-income-c8738cdd856c.json) |
| Polygon PoS Amoy | Yes | Yes | [payout](/records/chains/polygon-amoy-payout-c8738cdd856c.json), [income](/records/chains/polygon-amoy-income-c8738cdd856c.json) |

The vault holds one collateral asset, XLM, pledged in one Blend pool and sold on Soroswap. Credit is in USDC.

### Why a payout can't pay a Veltrin invoice

Payouts only go to EVM addresses. CCTP moves USDC between chains, and a Veltrin invoice's address is on Stellar, the same chain the vault is on. To pay someone who sent you a Veltrin invoice, pay their address on Base, Arbitrum, Ethereum or Polygon instead. The recorded weekly schedule did that, paying invoice VT-2026-012 to the recipient's Base address ([record](/records/payments/scheduled-run-c8738cdd856c.json)).

## Paying out

On **Pay**, pick the chain under **Arrives on**, then paste the recipient's address. The recipient field takes an EVM address, which has the same form on all four chains. Check you've picked the chain the recipient expects to be paid on.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Enter the recipient's address." | The field is empty. | Paste the recipient's address. |
| "That isn't an EVM address. It starts with 0x and has 40 more characters." | What you pasted isn't an EVM address. A Stellar address won't work here. | Ask the recipient for their address on Base, Arbitrum, Ethereum or Polygon. |
| "The capital letters don't match this address's checksum. Copy it again in full." | The address has a typo or was cut short. | Copy it again from the recipient. |
| "Use a number with at most 6 decimals, like 60 or 12.50." | USDC on the EVM chains has six decimals, and the amount has more. | Round the amount to six decimals. |

Stellar counts USDC with seven decimals and the EVM chains with six. The vault refuses any amount CCTP can't carry, and that refusal is on record as a failed transaction, [`96367901`](https://stellar.expert/explorer/testnet/tx/96367901e8eed7816f334318fdbf732fe7e9906c241cbc67f714c3d82e656f6a) ([record](/records/refusals/vault-c8738cdd856c.json)).

### What one payout to each chain looked like

These are recorded payouts from Stellar testnet. "Sent" is what the vault burned, "Arrived" is what the recipient got, and the difference is Circle's fee.

| Chain | Sent | Arrived | Circle's fee | Timing | Record |
| --- | --- | --- | --- | --- | --- |
| Base Sepolia | 1.052733 | 1.000000 | 0.052733 | Delivered 11.5 seconds after the burn, mint [`0x4431da93`](https://sepolia.basescan.org/tx/0x4431da93118a2235614b37d2e78ba74ac7395a3a5c68f60e9c37cb523b8531d6) | [25 Dec 2026](/records/activity/outside-app-c8738cdd856c.json) |
| Arbitrum Sepolia | 3.078861 | 3.000000 | 0.078861 | Attested 5.5 seconds after the burn, minted 3.5 seconds later in [`0xb808bd7d`](https://sepolia.arbiscan.io/tx/0xb808bd7d6b4a4a1e9f3386de5f5e269bcedf19e379f5e840d0700d914ea13ba2) | [28 Dec 2026](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json) |
| Ethereum Sepolia | 3.096741 | 3.000000 | 0.096741 | Attested 7.9 seconds after the burn, minted 11.2 seconds later in [`0x917f5437`](https://sepolia.etherscan.io/tx/0x917f54374ee50889b7e5eb157a49927b948c9348dfe9eea28b46476dd21a8227) | [25 Dec 2026](/records/chains/ethereum-sepolia-payout-c8738cdd856c.json) |
| Polygon PoS Amoy | 3.051539 | 3.000000 | 0.051539 | Attested 5.5 seconds after the burn, minted 4.2 seconds later in [`0xcda63023`](https://amoy.polygonscan.com/tx/0xcda630231e5e84cbf24069aca3a1843bed0ee89b885810c3bd0adc141645874c) | [28 Dec 2026](/records/chains/polygon-amoy-payout-c8738cdd856c.json) |

Each of those ran on one of the earlier demo vaults, since retired and emptied. The current demo vault paid 1 USDC to Base on 29 Dec 2026 ([record](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)). The first payouts ever made to Base Sepolia, on 20 Dec 2026, took 11.2 to 13.3 seconds from burn to mint ([record](/records/gate-zero/G0.3.json)). [Pay someone](/docs/pay-someone) walks through a payout, and [Fees](/docs/fees) explains Circle's fee.

## Getting paid

Every invoice has its own collection address on Stellar. A client pays it from Base Sepolia, Ethereum Sepolia, Arbitrum Sepolia or Polygon PoS Amoy on the checkout page. Circle signs the burn, and Veltrin's worker mints the USDC to that address on Stellar. Then your income rule splits it.

### Paying from Base, Arbitrum, Ethereum or Polygon

The person paying needs an EVM wallet in their browser, such as MetaMask or Coinbase Wallet, with test USDC on the chain they pay from and a little of its test gas token, which is ETH on the Sepolias and POL on Polygon PoS Amoy. If the invoice offers more than one chain, they choose under **Pay from**. Checkout then runs these steps, each shown on the page:

1. "Connect your wallet"
2. "Switch to" and the chain, such as "Switch to Base Sepolia"
3. "Check your USDC and gas"
4. "Allow Circle to move the USDC"
5. "Send it to the vault"
6. "Tell Veltrin to track it"

The payer signs two transactions: one lets Circle move exactly the invoice's amount plus its fee, and the next sends it. When it's done, checkout says "Sent from Base Sepolia. Once Circle signs it, Veltrin delivers it.", naming the chain they paid from, with **Follow the receipt**.

From Base, Arbitrum and Ethereum, checkout uses Circle's fast transfer, which carries a small fee and lands in seconds. Circle offers no fast transfer from Polygon PoS Amoy, so a payment from there is a standard one, and it's just as quick because Polygon is final within seconds. If Circle's fast allowance is used up, checkout sends a standard transfer and says it takes about 20 minutes. Circle's standard transfer has no fee but waits for the source chain to finalize, which took 17 minutes 49 seconds from burn to receipt in a recorded run from Base ([fast](/records/gate-zero/G0.4-fast.json), [standard](/records/gate-zero/G0.4-standard.json)).

| What the screen says | What it means | What to do |
| --- | --- | --- |
| A message that starts "This wallet holds" and ends "Get test USDC from Circle's faucet, then try again." | The wallet doesn't hold enough test USDC on that chain. | Tap **Open Circle's faucet**, then pay again. |
| "This wallet has no ETH on Base Sepolia to pay for gas. Get some for free from a faucet, then try again." | The wallet has nothing to pay gas with on that chain. The same message names the chain they're paying from and its gas token, ETH or POL. | Tap **Find test ETH for Base Sepolia**, which names your chain and its gas token, then pay again. |
| "The wallet is still on another network. Switch it to Base Sepolia and try again." | The wallet didn't switch chains when asked. | Switch the network in the wallet, then pay again. |
| "You closed the wallet without sending. Nothing was sent." | The payer declined in the wallet. | Pay again when ready. |
| "Your payment left Base Sepolia. Don't pay again." | The USDC was sent, and reporting it to Veltrin failed. | Tap **Report it again**. Don't send a second payment. |

The page names whichever chain the payer chose. [Get paid with an invoice](/docs/get-paid-with-an-invoice) covers the whole checkout, and [What happens when something fails](/docs/when-something-fails) covers stalled payments.

### The demo payer

A payer with no Base wallet can tap the demo payer's button on checkout, "Ask the demo payer to send" followed by the amount. It's a testnet Base key run by Veltrin's API, and it pays from Base Sepolia only, at most 5 USDC a payment, 5 USDC a day to any one vault and 30 USDC a day in total. See [Demo payer](/docs/glossary#demo-payer).

### Paying straight on Stellar

Someone on Stellar can send USDC directly to an invoice's address, which checkout shows under **Pays into** with a copy button. No CCTP transfer is involved, so there's no receipt with two chains. The worker checks invoice addresses once a minute and applies your rule to any USDC it finds there. In a recorded run, an account on Stellar sent 1 USDC to an invoice's address in [`03bcfea4`](https://stellar.expert/explorer/testnet/tx/03bcfea4592f1dc8ad884c2c225f0b7513e7b6b7c3f91574707a0e086c434f2a), and the worker swept it into the vault 81 seconds later in [`546222c6`](https://stellar.expert/explorer/testnet/tx/546222c6c47b89d6ee0fc66aed64f1a6eb0befd56e9c01b1ac282ed915bed0e6) ([record](/records/payments/stellar-transfer-c8738cdd856c.json)). An earlier run showed a direct USDC transfer on Stellar to a vault's W address, `WA3WDTUV...`, carrying its payment ID in the transfer's event, in [`69dcc2ec`](https://stellar.expert/explorer/testnet/tx/69dcc2ec2d0a0a9e87086f697015022bcf36d74fc660c8e9c0eac3aa5231bcba) ([record](/records/gate-zero/G0.5.json)).

### What one payment from each chain looked like

| Chain | Sent | Arrived | Circle's fee | Timing | Record |
| --- | --- | --- | --- | --- | --- |
| Base Sepolia | 1.000000 | 0.999870 | 0.000130 | Attested 5.7 seconds after the burn, minted on Stellar 3.7 seconds later | [28 Dec 2026](/records/gate-zero/G0.4-fast.json) |
| Arbitrum Sepolia | 1.000000 | 0.999870 | 0.000130 | Attested 3.4 seconds after the burn, minted on Stellar 4.3 seconds later | [24 Dec 2026](/records/chains/arbitrum-sepolia-income.json) |
| Ethereum Sepolia | 1.000000 | 0.999900 | 0.000100 | Attested 20.8 seconds after the burn in [`0x815a1ec9`](https://sepolia.etherscan.io/tx/0x815a1ec96ecb0e7152b7fa500623259ef200aa45d904ec1dec6ef7318191c26b), minted on Stellar 5.6 seconds later | [26 Dec 2026](/records/chains/ethereum-sepolia-income-c8738cdd856c.json) |
| Polygon PoS Amoy | 1.000000 | 1.000000 | 0.000000 | Attested 6.7 seconds after the burn in [`0x978ce2fe`](https://amoy.polygonscan.com/tx/0x978ce2fe69b20c70438a232f797d3d163602a2c00ddb68971bcb6f415c9efa53), minted on Stellar 3.6 seconds later | [28 Dec 2026](/records/chains/polygon-amoy-income-c8738cdd856c.json) |

The Arbitrum payment split 0.499935 to the debt, 0.199974 to the reserve and 0.299961 to the owner, in [`1b8bbbd9`](https://stellar.expert/explorer/testnet/tx/1b8bbbd9e59af3668a9228fce952d84cd9c34b555dd2afd9354d9ad26dee1b7b). The Ethereum payment was sent the way a browser wallet sends it, an approve and then the burn, with the payer paying 0.000000061 ETH of gas for both. It split 0.49995 to the debt, 0.19998 to the reserve and 0.29997 to the owner, in [`e7f571c4`](https://stellar.expert/explorer/testnet/tx/e7f571c476561f39e753f99fae7b670ac1e14338f8dbc7673ed90e81bcf28df8). The Polygon PoS Amoy payment arrived in full, with no fee taken by Circle, and split 0.5000000 to the debt, 0.2000000 to the reserve and 0.3000000 to the owner, in [`fe9c8759`](https://stellar.expert/explorer/testnet/tx/fe9c87597b8905d85e53c4a2795659570941a02932e4c6403920ba008d3b11b2).

## Check the chains yourself

[/status](/status) checks the API, its database, the Stellar RPC, the settlement worker and the demo payer live. [/sources](/sources) lists every third-party address Veltrin uses on each chain, with the official page it came from. [Official sources](/docs/official-sources) explains each one, and [Evidence](/docs/evidence) explains every record linked on this page.
