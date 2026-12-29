This page takes you from your first look at Veltrin to a funded vault of your own. You can watch the demo vault with no wallet at all, or connect a Stellar wallet, create your vault in one transaction and add XLM or USDC to it.

Veltrin runs on Stellar testnet and pays out on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. There's no account to make and no email to give. Your wallet is the only sign-in, and no real money moves.

## Watch the demo vault

The demo vault is a vault funded on testnet with XLM, with real debt from a borrow and a payment to Base, and USDC cash to pay from. Anyone can watch it. Only its owner can sign for it.

1. Open [/demo](/demo). You can also tap **Open the demo** on [/start](/start), **Watch the demo vault instead** in the wallet sheet, or **Watch the demo vault** on any app screen that asks you to connect.
2. The app opens **Home** for vault `CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X`, and the top bar shows "Demo vault, watch-only".
3. Look around. **Home** shows **Available cash**, **Available credit**, **Total debt** and **In transit**, what's **Up next**, the loop under **How your money moves**, the vault's rule, its credit and the latest payments under **Activity**. **Pay**, **Get paid**, **Credit**, **Activity** and **Rules** all read the same vault.
4. Open any payment in **Activity** to see its receipt, with the Stellar hash and the hash on the other chain.

Controls that need a signature are turned off in the demo. Forms say "The demo vault is watch-only. Connect your own wallet to sign." and **Get paid** says "Watch-only demo vault. Opening an invoice's address takes the owner's signature. Connect your own wallet to try it on your vault."

The demo vault's own history is on record: its deploy on the pool from Blend's official v2.1 factory ([record](/records/deploy/vault-c8738cdd856c-CAIETK7V.json)), the Blend position it holds in its own name ([record](/records/gate-zero/G0.2.json)), and a 2 USDC borrow paid out to Base in the same transaction ([record](/records/gate-zero/G0.6.json)). The earlier demo vault, `CBQNWCZU…`, ran on the self-deployed v2.1 pool, now retired. Its records stay: the 25 USDC payout to Base from credit and the two invoices that repaid part of it ([record](/records/demo/fund-vault-c8738cdd856c.json)), and payouts to Arbitrum and Polygon PoS Amoy [made outside the app](/docs/glossary#made-outside-the-app) ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json), [record](/records/chains/polygon-amoy-payout-c8738cdd856c.json)).

To leave the demo, tap **Connect wallet** in the top bar.

## Before you connect

You need three things.

- A Stellar wallet in your browser. The wallet sheet lists every wallet that Stellar Wallets Kit supports and puts the ones it finds in your browser first. On the **Which wallets work** page linked from [/start](/start), each wallet shows **Detected** or **Install**, and every one is marked "Not tested here" under **Checked by Veltrin**. A wallet marked that way may well work. It hasn't been run through Veltrin's checks yet.
- The wallet set to Testnet. Veltrin signs on testnet only and asks you to switch if your wallet is on another network.
- Some test XLM in your Stellar account. Creating the vault is one transaction, and your account pays its network fee in XLM.

Connecting asks your wallet for two things: your address, to find your vault, and a signature on each transaction Veltrin built and showed you first. It doesn't ask for auth entries or signed messages, and connecting keeps no session on a server.

Veltrin never asks for your seed phrase or private key, and never stores them.

## Connect a Stellar wallet

1. Go to [/start](/start) and tap **Connect wallet**. Inside the app, use **Connect wallet** in the top bar, or **Connect** on a phone.
2. The sheet "Connect a Stellar wallet" opens. Tap your wallet. A wallet that isn't in this browser shows **Install** and opens its own site instead.
3. Approve sharing your address in the wallet.
4. Veltrin takes you to [/app](/app) and looks up your vault. If your account has no vault yet, it takes you to **Create your vault**.

Your account shows in the top bar. Tap it to open "Your wallet", with **Settings** and **Disconnect**. Disconnecting only forgets the wallet in this browser. Your vault and anything already sent stay as they are.

### If connecting doesn't work

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "You closed the wallet without signing. Nothing was sent." | You closed or declined the wallet's prompt. | Tap your wallet again and approve it. |
| "That wallet isn't available in this browser. Install it or pick another." | The wallet you picked isn't installed or enabled here. | Install it, or pick a wallet marked as found. |
| "The wallet said: ..." | The wallet refused for its own reason, given after the colon. | Read the wallet's reason and fix it there, then try again. |
| "Wallets didn't load" | The list of wallets couldn't be read in this browser. | Tap **Try again**. |
| "Your vault couldn't be looked up" | Veltrin couldn't ask the API which vault belongs to your account. | Tap **Try again**. If it says "Veltrin's server can't be reached. Check your connection and try again.", check your connection, then [/status](/status). |

## Create your vault

1. On [/app/vault/new](/app/vault/new), the page "Create your vault." shows the **Owner**, which is your account, the **Vault address** it will have, its **Status** as "Not created yet", the Blend pool it **Lends and borrows in**, and the **Network**, Stellar testnet.
2. Tap **Create your vault**. The button reads "Checking it against the vault" while Veltrin builds the transaction, then "Waiting for your wallet".
3. Your wallet shows the transaction. Check it and sign. The button reads "Sending to Stellar".
4. When the ledger includes it, the app takes you to **Add funds**. The status turns to **Created**, and a link that starts with "Created in" opens the transaction on stellar.expert.

The vault's address follows from your account, so you'll always get the same vault. If you come back to **Create your vault** after it exists, the page says "Your vault is ready" with **Open your vault**.

If Stellar accepted the transaction and no ledger has included it yet, you'll see "Stellar accepted it and no ledger has included it yet. This page updates once it lands." Wait on the page. Until it lands, the link starts with "Sent as" instead.

### If creating the vault fails

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "This account already has a vault on the current code" | Your account already created its vault. | Tap **Open your vault**, or go to [/app](/app). |
| "Your wallet is set to another network. Switch it to Testnet and sign again." | The wallet is on mainnet or another network. Veltrin won't sign there. | Switch the wallet to Testnet and tap **Create your vault** again. |
| "You closed the wallet without signing. Nothing was sent." | You declined in the wallet. | Tap **Create your vault** again when you're ready. |
| "The network would refuse this right now. Check the amount and try again" | Veltrin tried the transaction against Stellar before asking you to sign, and it would fail. | Check that your account has test XLM for the fee, then try again. |
| "This transaction wasn't prepared here or has expired. Ask for a new one" | The transaction you signed is older than its five-minute window, or Veltrin didn't build it. | Tap **Create your vault** again to get a fresh one. |
| "The network did not accept it. Nothing changed. Ask for a new transaction and try again" | Stellar didn't take the transaction. | Tap **Create your vault** again. |
| "The network ran it and it failed, so nothing changed. Transaction ..." | Stellar included it and it failed. The hash follows. | Open the hash on stellar.expert to see why, then try again. |

## Add your first funds

**Add funds** is at [/app/fund](/app/fund). The page says what each kind of money does: XLM you add is pledged as collateral, so you can pay from credit and keep it. USDC you add is cash, spent first when you pay.

1. Under **Add XLM as collateral**, type an amount in **Amount** and tap **Add XLM**. It goes into the Blend pool in your vault's name and raises what you can borrow.
2. Sign in your wallet. When it lands, the card says "Add collateral: done." with a link to the transaction.
3. To add cash too, type an amount under **Add USDC as cash** and tap **Add USDC**. It moves from your wallet into the vault. When it lands, the card says "Add cash: done."

You can start with XLM alone. With no cash, the vault pays from credit against your XLM or by selling some of it.

Back on **Home**, the headline tells you how much USDC you can pay today while keeping all your XLM. Until you add anything it says "Your vault is ready. Add XLM to start paying from credit." and shows **Add funds**.

The right side of **Add funds** shows your vault's address as a QR code. It's a contract address, so only a wallet that can send to contracts can pay it directly. Use **Add XLM** and **Add USDC** instead, which move funds through the vault and count them right away.

### If an amount is refused

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Enter an amount." | The box is empty. | Type an amount. |
| "Use a number with up to 7 decimal places, like 25 or 12.5." | The amount has letters, or more than seven decimals. | Retype it as a plain number. |
| "The amount has to be above zero." | You entered 0. | Enter more than zero. |
| "The network would refuse this right now. Check the amount and try again" | Stellar would fail the transaction, for example if your wallet doesn't hold that much. | Check your wallet's balance and try a smaller amount. |

[Add funds](/docs/add-funds) covers withdrawing, and what each kind of money lets you do.

## Find your way around

On a computer the menu runs down the left side: **Home**, **Pay**, **Get paid** and **Credit** first, then **Activity**, **Rules**, **Settings** and **Help**, with your credit line at the foot. On a phone, the bottom bar has **Home**, **Pay**, **Get paid** and **Credit**, and **More** opens the rest. To jump to any page or action, press ⌘K on a Mac, Ctrl K elsewhere, or / when you're not typing in a field, or tap the search button in the top bar.

| Where | What you'll find |
| --- | --- |
| **Home** | What you can pay today, **Available cash**, **Available credit**, **Total debt**, **In transit**, what's up next, your vault's address, the loop of your money, your rule, your credit and your latest activity. **Pay someone** and **Get paid** start from here. |
| **Pay** | A new payment to an EVM address on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy, with every plan the vault can pay it by. **Scheduled payments** holds payments that fall due every 1, 7, 14 or 30 days. |
| **Get paid** | Your invoices, waiting and paid, **New invoice** and **Export CSV**. |
| **Credit** | What you owe, your health against your floor, and repaying or withdrawing. **Add funds** holds **Add XLM** and **Add USDC**. |
| **Activity** | Every payment in and out, and calls the vault refused. |
| **Rules** | How each payment you get splits between your debt, a reserve and you. |
| **Settings** | Your wallet, your vault's address, the network and how Veltrin looks on this device. |

The foot of the menu always shows "Stellar testnet", and so does the end of **More** on a phone. **Settings** says the same under **Network**: mainnet is off, and no setting turns it on.

## What to do next

1. Set your rule on **Rules** before you send any invoices, so income repays debt the moment it lands. See [Your income rule](/docs/your-income-rule).
2. Make your first payment from **Pay**. See [Pay someone](/docs/pay-someone) and [Fund a payment](/docs/fund-a-payment).
3. Make an invoice on **Get paid** and share its checkout link. See [Get paid with an invoice](/docs/get-paid-with-an-invoice).

[Chains and testnet](/docs/chains-and-testnet) explains which chains you can pay to and get paid from. Before you rely on anything here, read [Security](/docs/security) and [Limits](/docs/limits).
