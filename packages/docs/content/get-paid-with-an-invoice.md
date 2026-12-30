An invoice asks for a fixed amount of USDC and gets its own address on Stellar. Your client pays it from a wallet on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, Circle CCTP delivers the USDC to that address, and your [income rule](/docs/your-income-rule) splits it between your debt, your reserve and your own Stellar account as it lands.

Everything here runs on testnet, so no real money moves. See [Chains and testnet](/docs/chains-and-testnet) for which chains are offered and why.

## Before you start

- Have a vault of your own and connect the Stellar wallet that owns it. See [Open a vault](/docs/open-a-vault). The demo vault is watch-only, so its **New invoice** button stays off and the screen says "Watch-only demo vault. Opening an invoice's address takes the owner's signature. Connect your own wallet to try it on your vault."
- Set your income rule. Without one, payments still arrive but wait at the invoice's address and nothing is split. The **Get paid** screen shows "No rule yet" with a **Set your rule** link until you do. See [Your income rule](/docs/your-income-rule).

## Create an invoice

1. Open **Get paid** at [/app/receive](/app/receive). Tap **New invoice**, or **Make your first invoice** if you don't have one yet.
2. Fill in **Title**, which the payer sees. The counter beside it reads "0 of 80" as you type.
3. Enter the **Amount** in USDC, up to six decimal places. The hint under it says "The payer adds Circle's fee on top, so the full amount reaches your vault."
4. Pick a **Due date** if you want one. It's optional.
5. Check the panel called **What the payer sees**. It shows the title, the amount and the due date as the checkout will, with the line "Through Circle CCTP. The amount is locked."
6. Tap **Create and sign to open it**. The button reads "Saving the invoice", then "Checking it against the vault", "Waiting for your wallet" and "Sending to Stellar".
7. Sign in your Stellar wallet. That one transaction opens the invoice's address. When Stellar confirms it, the app takes you to the invoice at `/app/invoices/<id>`.

The form checks what you typed before anything is saved.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Give it a title the payer will recognise." | The title is empty. | Type a title. |
| "Keep it to 80 characters." | The title is longer than 80 characters. | Shorten it. |
| "Enter an amount like 25 or 12.50, with at most six decimals." | The amount isn't a plain number, or has more than six decimals. | Type it again without symbols or extra digits. |
| "The amount has to be above zero." | The amount is 0. | Ask for more than zero. |
| "One invoice can ask for at most 1,000,000 USDC." | The amount is over the cap. | Split it into several invoices. |
| "Pick today or a later date." | The due date is in the past. | Pick another date or clear it. |

### If the signature doesn't go through

The invoice is saved before your wallet opens, so closing the wallet or a failed send leaves an invoice with no address. The form then says "Your invoice is saved, but its address isn't open yet." followed by the reason and "You can sign again now or open it later from the invoice."

- Tap **Sign again** to get a fresh transaction and sign it.
- Tap **Go to the invoice** and open it from there later with **Open it**.

The reasons you'll see are the same as in [Open the invoice's address](#open-the-invoices-address).

## Open the invoice's address

An invoice's address is a small collection contract that your vault deploys with its `open_collection` call. The vault checks the owner's signature on that call, so only the owner can open an invoice. See [Contracts](/docs/contracts). Opening costs a small testnet fee and one signature. In the demo vault's run, the invoice "Logo cleanup" was opened in [`3577b045`](https://stellar.expert/explorer/testnet/tx/3577b045b8b29a07fbb5cd868558da1848c011c2e12663fc9aace11dd252c0f9) ([run](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)).

If an invoice isn't open yet, its page shows "Open the invoice before you share it." and "Its address on Stellar doesn't exist yet, so nobody can pay it. Opening it takes one signature."

1. On the invoice, tap **Open it**.
2. Sign in your wallet. The button shows the same steps as when you created it.
3. If Stellar hasn't confirmed it by the time the app hears back, the notice says "Sent. Stellar hasn't confirmed it yet, so this can take a few more seconds." The invoice changes to **Open** once it does.

Anyone can ask Veltrin's API to make an invoice for any vault, so an invoice stays out of your list until its address is open on chain. Until then it isn't on **Get paid**, isn't in the CSV, and the worker doesn't watch its address. The first time the invoice is read after its address opens, it's listed. An invoice whose address nobody opened within 24 hours is deleted the next time anyone creates an invoice, but only if nothing has paid it and its address holds no USDC. One whose address is open by then is listed instead, and one that was paid or holds USDC is never deleted.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "You closed the wallet without signing. Nothing was sent." | You dismissed the wallet. | Tap **Sign again** or **Open it**. |
| "Your wallet is set to another network. Switch it to Testnet and sign again." | Your wallet is on Stellar mainnet or another network. | Switch the wallet to Testnet and sign again. |
| "The network would refuse this right now. Check the amount and try again" | The API ran the transaction against the vault first and it would fail. | Try again in a moment. If it keeps happening, check that this is your vault. |
| "This transaction wasn't prepared here or has expired. Ask for a new one" | The transaction is more than five minutes old, or it was already sent. | Tap **Sign again** or **Open it** for a fresh one. |
| "The vault's owner did not sign it" | The wallet that signed isn't the vault's owner. | Connect the wallet that owns the vault. |
| "The transaction differs from the one that was reviewed" | What came back from the wallet isn't the transaction the API built. | Ask for a fresh one and sign it without changes. |
| "The network did not accept it. Nothing changed. Ask for a new transaction and try again" | Stellar refused the transaction when it was sent. | Ask for a fresh one and sign again. |
| "The network ran it and it failed, so nothing changed. Transaction" and a hash | The transaction reached the ledger and failed. | Open the hash on Stellar Expert to see why, then try again. |
| "This invoice is already open" | Someone already opened it. | Reload the invoice. |

## Share the checkout link

Once the invoice is open, the **Share the checkout link** card on its page has everything your client needs.

- A QR code of the link.
- The link itself, `veltrin.xyz/checkout/<id>`, with a copy button beside it.
- **Open checkout**, to see the page your client sees.
- **Download PDF**, for an invoice to send by email. See [Download the PDF or CSV](#download-the-pdf-or-csv).

The note on the card changes with the invoice. Before it's open it says "The link works once the invoice is open." While it's waiting for money it says "Anyone with it can pay from a Base wallet. No account needed." Once it's paid it says "Paid in full. The link now shows the payer their receipt."

The checkout page needs no login. The link is the invitation, and the invoice fixes the amount, so the payer can't change it.

## How your client pays

The checkout page at `/checkout/<id>` reads "Pay X USDC for" and the invoice's title. Under it are the invoice's **Status**, **Circle fee, at most**, **You send**, **Pays into** and **Due**. **You send** is the invoice amount plus Circle's fee at most. Whatever part of that fee Circle doesn't take lands in the vault with the payment, so the vault gets at least the full amount. In the demo vault's run, the 2 USDC invoice from Base delivered 2.000262 USDC ([run](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)). For how the fee is worked out, see [Fees](/docs/fees).

### From a wallet on Base, Arbitrum, Ethereum or Polygon

1. Open the checkout link.
2. Under **Pay from**, pick **Base Sepolia**, **Ethereum Sepolia**, **Arbitrum Sepolia** or **Polygon PoS Amoy**. A link ending in `?from=arbitrum-sepolia` opens with Arbitrum picked, `?from=ethereum-sepolia` with Ethereum, and `?from=polygon-amoy` with Polygon PoS Amoy.
3. Tap **Pay with** and the wallet's name, such as **Pay with MetaMask**. The page lists every wallet your browser announces.
4. Follow the steps on the page as they tick off: "Connect your wallet", "Switch to Base Sepolia", "Check your USDC and gas", "Allow Circle to move the USDC", "Send it to the vault" and "Tell Veltrin to track it".
5. Approve two transactions in your wallet. The first allows Circle to move exactly this amount. The second sends it. Each step shows its transaction hash, linked to the chain's explorer, once it's included. You pay a little gas on that chain, in Sepolia ETH or in POL on Polygon PoS Amoy.
6. The page says "Sent from Base Sepolia. Once Circle signs it, Veltrin delivers it." and "It usually lands in the vault in about half a minute. This page follows it." Tap **Follow the receipt** to watch it arrive. See [Receipts and activity](/docs/receipts-and-activity).

If the wallet asks to add the network, approve it. The page adds the chain for you when the wallet doesn't know it.

The last step reports the burn to Veltrin. Veltrin reads the transaction from the chain and records it only if it really pays this invoice's address, never on the payer's word. If the chain hasn't confirmed it yet, the page asks again up to six times, three seconds apart.

Once the page says "Your payment left Base Sepolia. Don't pay again." the USDC has left the payer's wallet, even if the report to Veltrin failed. Tap **Report it again**, or copy the hash with the button beside it. Don't pay a second time. A payment Veltrin never heard about still reaches the invoice's address, and the worker's sweep counts it. See [A straight USDC transfer on Stellar](#a-straight-usdc-transfer-on-stellar).

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "The owner hasn't opened this invoice yet, so its address can't receive money. Ask them to open it, then come back." | The invoice's address doesn't exist yet. | Ask the owner to tap **Open it**. |
| "This invoice is already paid." | It's received the full amount. | Nothing. The page shows the receipt. |
| "A payment is already on its way. Wait for it to land before sending more." | A payment to this invoice is still moving. | Wait for it to land. |
| "No EVM wallet found in this browser. Install one like MetaMask or Coinbase Wallet, or use the demo payer below." | The browser has no EVM wallet. | Install one, or use the [demo payer](#with-the-demo-payer). |
| "This wallet holds X USDC on Base Sepolia and the payment needs Y with Circle's fee. Get test USDC from faucet.circle.com, then try again." | The wallet holds X, less than **You send**, which is Y. | Get test USDC from faucet.circle.com. |
| "This wallet has no ETH on Base Sepolia to pay for gas. Get some from a Base Sepolia faucet, then try again." | The wallet can't pay gas. On Polygon PoS Amoy the message asks for POL. | Get Sepolia ETH from a faucet for that chain, or POL for Polygon PoS Amoy. |
| "You closed the wallet without sending. Nothing was sent." | You dismissed the wallet. | Tap **Try again with** and the wallet's name. |
| "The wallet hasn't allowed this site yet. Connect it and try again." | The wallet hasn't connected this site. | Connect it in the wallet, then try again. |
| "The wallet already has a request open. Finish or close it there first." | Another prompt is waiting in the wallet. | Finish or close it, then try again. |
| "The wallet is still on another network. Switch it to Base Sepolia and try again." | The wallet didn't switch chains. | Switch it by hand, then try again. |
| "Base Sepolia ran the transaction and it failed, so nothing was paid. Transaction" and a hash | The approval or the send reverted. | Open the hash on the explorer, then try again. |
| "Base Sepolia hasn't included transaction" and a hash, then "after five minutes. Check it in your wallet before paying again." | The chain hasn't included it after five minutes. | Check the transaction in your wallet before you pay again. |
| "The checkout came back without its two calls. Reload the page and try again." | Veltrin's answer was incomplete. | Reload the page. |
| "Base Sepolia hasn't confirmed that transaction yet. Try again in a few seconds" | The report reached Veltrin before the chain confirmed the burn, six times in a row. | Tap **Report it again**. |
| "That transaction failed on Base Sepolia, so nothing was sent" | The burn reverted. | Pay again from the checkout. |
| "That transaction doesn't pay this invoice's address" | The burn went somewhere else. | Check the checkout link is the right invoice. |
| "That transaction is already recorded for a different payment" | The hash was reported for another invoice. | Check you reported the right hash. |
| "Veltrin's server can't be reached. Check your connection and try again." | The page can't reach Veltrin's API. | Check your connection. If the USDC already left, tap **Report it again** later. |

Each payment from checkout sends the invoice's full amount, even when part of it has already arrived.

### With the demo payer

Someone without Base funds can still watch income arrive. The card **No Base wallet? Use the demo payer** sits on the checkout page and on your own invoice page. A payer run by Veltrin sends test USDC from Base Sepolia to the invoice.

The demo payer is capped, and each cap counts the last 24 hours ([Limits](/docs/limits)).

- At most 5 USDC a payment, so the invoice has to be for 5 USDC or less.
- At most 5 USDC a day to any one vault.
- At most 30 USDC a day across every vault.

1. Read the line under the card's title, "Up to 5.00 USDC a day for each vault, X USDC left today across all of them." X is what's left of the 30 USDC daily total.
2. Tap **Ask the demo payer to send X USDC**, where X is your invoice's amount. The button reads "Sending from Base", then "Sent. Watch it land".
3. The payment shows up under **Payments** on the invoice, and follows the same path as any other.

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "The invoice has to be open before anyone can pay it." | The address isn't open. | Tap **Open it** first. |
| "The demo payer sends at most 5.00 USDC. Make an invoice for less to try it." | The invoice is over 5 USDC. | Make a smaller invoice, or pay from a wallet. |
| "The demo payer has X USDC of test funds left today. Try a smaller invoice or come back tomorrow." | Your invoice is more than the X USDC left of the 30 USDC daily total. | Make a smaller invoice or wait. |
| "The demo payer sends up to 5.000000 USDC a day to each vault, and this vault has had its share today. Try again tomorrow or pay from your own Base wallet" | Your vault used its 5 USDC in the last 24 hours. | Wait, or pay from a wallet. |
| "The demo payer sends up to 5.000000 USDC a day to each vault, and this vault has X USDC of it left today. Make an invoice for that much or less, or pay from your own Base wallet" | Your vault has part of its share left. | Make an invoice for that much or less. |
| "The demo payer has spent today's test funds. Try again tomorrow or pay from your own Base wallet" | The 30 USDC daily total is spent. | Wait, or pay from a wallet. |
| "The demo payer is out of test USDC. Pay from your own Base wallet instead" | Its Base account ran low. | Pay from a wallet. |
| "The demo payer couldn't send on Base just now. Nothing was sent. Try again" | The send to Base failed. Nothing was spent. | Try again. |
| "The demo payer isn't running on this server. Pay from a Base wallet instead." | This server has no demo payer. | Pay from a wallet. |
| "The payer's allowance couldn't be read." | Veltrin couldn't read its status. | Reload, or pay from a wallet. |

### A straight USDC transfer on Stellar

Anyone holding Circle's testnet USDC on Stellar can send it to the invoice's address directly. Copy it from **Pays into** on the invoice or the checkout. No checkout is involved and nothing is reported to Veltrin.

Every minute the worker looks at each listed invoice address that no transfer is following. When one holds at least 0.10 USDC, it calls `allocate`, which sweeps the whole balance into the vault and applies your rule. Less than that waits at the address until more arrives, so a few stroops sent to every address can't make Veltrin pay a fee for each, and anyone can still call `allocate` on it. The worker saves that call before sending it and records what it moved once it lands. Only then does the invoice count the money, so a straight transfer shows up in **Received** after the worker's next pass. The same sweep catches a payment from Base, Arbitrum or Ethereum that the payer never reported. In a recorded run, an account on Stellar sent 1 USDC straight to a 1 USDC invoice's address in [`03bcfea4`](https://stellar.expert/explorer/testnet/tx/03bcfea4592f1dc8ad884c2c225f0b7513e7b6b7c3f91574707a0e086c434f2a). The worker swept it in [`546222c6`](https://stellar.expert/explorer/testnet/tx/546222c6c47b89d6ee0fc66aed64f1a6eb0befd56e9c01b1ac282ed915bed0e6) and the rule split it 0.50 repaid, 0.20 reserved and 0.30 to the owner. The invoice read **Paid** 81 seconds after the transfer landed ([record](/records/payments/stellar-transfer-c8738cdd856c.json)).

## Invoice statuses

An invoice counts money only once it's delivered, never when it's merely sent. A payment Veltrin followed counts once it's delivered to the address. A straight transfer counts once the worker's sweep has split it.

| Status | What it means |
| --- | --- |
| **Not open yet** | The invoice is saved but its address doesn't exist on Stellar. Nobody can pay it. |
| **Open** | The address is open and nothing has arrived. |
| **Payment on its way** | A payment has left the payer's chain and hasn't been delivered yet. |
| **Partly paid** | Some USDC has arrived, less than the amount. |
| **Paid** | At least the full amount has arrived. |

The invoice page shows a progress bar, "X of Y USDC received", with "X to go" under it or "Fully received". Under **Payments**, each one reads "X USDC delivered", "X USDC sent" or "Reading the amount", with its date, where its money is, and a status. Tap one to open its receipt. Before any arrive, it says "No payments yet" and "When a payer sends from Base, Arbitrum or Ethereum, it shows up here within seconds and lands in your vault in about half a minute."

On **Get paid**, invoices still waiting sit under **Waiting for payment** and the rest under **Paid**. A partly paid invoice shows how much is in, "X in".

## What happens when a payment lands

1. The payer's burn confirms on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy.
2. Circle signs the burn.
3. Veltrin's worker calls `mint_and_forward` on Circle's CctpForwarder contract, which mints the USDC to the invoice's address on Stellar. Circle's own forwarding service doesn't deliver to Stellar. Anyone holding Circle's attestation can make the same call.
4. The worker calls `allocate`. The vault sweeps the address and splits what it received by your rule.

In the demo vault's run, a 2 USDC invoice the demo payer paid from Base split 1.000131 to repay debt, 0.4000524 to the reserve and 0.6000786 to the owner. The burn was [`0x9ce2a7c5`](https://sepolia.basescan.org/tx/0x9ce2a7c5041abe59a3a8280a6d255b260f73a306beccb74eb00ba0be370f99d4) on Base Sepolia, the mint [`ba4c6604`](https://stellar.expert/explorer/testnet/tx/ba4c66043f71097a727ed25d1a6e36625c341e9a7dc9aef6d7af3e245f6c9890) and the split [`14108f46`](https://stellar.expert/explorer/testnet/tx/14108f46aa4dc59a59671263ffd73c8c6f0e89c3b42a8e99d159c5c30bcb2466) on Stellar ([run](/records/demo/round-trip-c8738cdd856c-CAIETK7V.json)). Its receipt is at [/receipt/823f1501-5c3b-4ec9-a719-b85aef5eae76](/receipt/823f1501-5c3b-4ec9-a719-b85aef5eae76). On the earlier demo vault, a 1.5 USDC invoice paid from Arbitrum split the same way, burned in [`0x80a274f3`](https://sepolia.arbiscan.io/tx/0x80a274f3e32215813a01232c5b6515cd51f53e4edbda171ce61d294a4ef99fe4) ([run](/records/demo/fund-vault-c8738cdd856c.json)).

In a timed run with fast finality, a payment was received and split 16.6 seconds after its transfer was recorded ([run](/records/settlement/in-fast.json)). Anyone can call `allocate`, and the split comes out the same whoever does ([G0.7](/records/gate-zero/G0.7.json)). When another account delivered and split a payment first, the worker found both transactions and sent none ([run](/records/settlement/in-settled-by-others.json)).

If something stops a payment partway, its receipt says what happened. See [What happens when something fails](/docs/when-something-fails).

## Download the PDF or CSV

**Download PDF** on the invoice page saves a one-page A4 invoice. It has the title, the amount, **Status**, **Received**, **Due**, **Issued**, **Invoice number**, **Pay from**, **Pays into**, **Settles on** and **Pay online** with the checkout link, then a line for each payment with its receipt ID. Its status reads "Open", "Payment on its way", "Partly paid" or "Paid". An invoice whose address isn't open has no PDF. The API refuses it with "the owner hasn't opened this invoice yet".

**Export CSV** on **Get paid** appears once you have an invoice. It saves your 50 newest listed invoices, one row each, with the columns `id`, `title`, `amount_usdc`, `received_usdc`, `status`, `due_on`, `created_at`, `pays_into`, `paid_from` and `checkout`. Amounts have six decimals. `status` uses the API's names, `open`, `paying`, `partly_paid` and `paid`. A cell that starts with `=`, `+`, `-` or `@` is saved as text, so a spreadsheet won't run it as a formula.

## Related pages

- [Your income rule](/docs/your-income-rule) decides how each payment splits.
- [Receipts and activity](/docs/receipts-and-activity) shows every payment in and how to check its hashes.
- [Fees](/docs/fees) explains Circle's fee on the payer's side.
- [Limits](/docs/limits) lists the demo payer's caps and the chains income can come from.
- [API](/docs/api) has the invoice routes behind these screens.
