This page takes you from your first look at Veltrin to a funded vault of your own. You can watch the demo vault with no wallet at all, start with a passkey on your phone or computer, or connect a Stellar wallet, then create your vault and add XLM or USDC to it.

Veltrin runs on Stellar testnet and pays out on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. There's no email to give. A passkey or your Stellar wallet is the only sign-in, and no real money moves.

## Watch the demo vault

The demo vault is a vault funded on testnet with XLM, with real debt from a borrow and a payment to Base, and USDC cash to pay from. Anyone can watch it. Only its owner can sign for it.

1. Open [/demo](/demo). You can also tap **Open the demo** on [/start](/start), **Watch the demo vault instead** in the wallet sheet, or **Watch the demo vault** on any app screen that asks you to connect.
2. The app opens **Home** for vault `CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X`, and the top bar shows "Demo vault, watch-only".
3. Look around. **Home** shows **Available cash**, **Available credit**, **Total debt** and **In transit**, what's **Up next**, the loop under **How your money moves**, the vault's rule, its credit and the latest payments under **Activity**. **Pay**, **Get paid**, **Credit**, **Activity** and **Rules** all read the same vault.
4. Open any payment in **Activity** to see its receipt, with the Stellar hash and the hash on the other chain.

Controls that need a signature are turned off in the demo. Forms say "The demo vault is watch-only. Connect your own wallet to sign." and **Get paid** says "Watch-only demo vault. Opening an invoice's address takes the owner's signature. Connect your own wallet to try it on your vault."

The demo vault's own history is on record: its deploy on the pool from Blend's official v2.1 factory ([record](/records/deploy/vault-c8738cdd856c-CAIETK7V.json)), the Blend position it holds in its own name ([record](/records/gate-zero/G0.2.json)), and a 2 USDC borrow paid out to Base in the same transaction ([record](/records/gate-zero/G0.6.json)). The earlier demo vault, `CBQNWCZU…`, ran on the self-deployed v2.1 pool, now retired. Its records stay: the 25 USDC payout to Base from credit and the two invoices that repaid part of it ([record](/records/demo/fund-vault-c8738cdd856c.json)), and payouts to Arbitrum and Polygon PoS Amoy [made outside the app](/docs/glossary#made-outside-the-app) ([record](/records/chains/arbitrum-sepolia-payout-c8738cdd856c.json), [record](/records/chains/polygon-amoy-payout-c8738cdd856c.json)).

To leave the demo, tap **Connect wallet** in the top bar.

## Start with a passkey

A passkey account needs no wallet app and no seed phrase. Face ID, Touch ID or your device's screen lock signs for it. The account is a smart account on Stellar testnet, a contract whose first rule names your passkey as its signer, and Veltrin's fee relay pays the network fee for every call it makes.

1. Go to [/start](/start) and tap **Create your passkey**. Your device asks to save a passkey for veltrin.xyz. Approve it.
2. Under **Make your passkey and account**, the page shows your account's address, which starts with C, and a link that starts with "Created in" to the transaction that made it.
3. Under **Create your vault**, tap **Sign to create your vault** and approve the passkey prompt. The vault's address follows from your account, so it's always the same vault.
4. Under **Save a recovery key**, tap **Sign to add a recovery key** and approve the prompt. The key is made in your browser, and the page shows it once under **Your recovery key**, as text with your account's address and the key, which starts with S. Tap **Copy** or **Download as a file** and keep it somewhere only you can reach. Veltrin keeps no copy.
5. Tick "I saved my recovery key somewhere only I can reach." and tap **Open your vault**.

You can tap **Skip for now** instead of adding the recovery key, and add one later under **Account recovery** in **Settings**. Until you do, losing every device that holds your passkey locks the account.

Anyone with the recovery key controls your account. Its rule covers every call to the account itself, which is how it adds a passkey on a new device, and through the account it can also move what your vault holds. Keep it as safe as the passkey.

Once the account exists, Veltrin's fee account sends it 20 testnet XLM, once. That covers the demo: add it as collateral, pay 1 USDC from credit, and turn on automatic repayment, since the fee relay pays every network fee and the repayment spends your vault's cash. Step 1 shows "Veltrin sent your account 20 testnet XLM to start" with a link to the transfer, and so does **Add funds**.

Veltrin sends at most 400 XLM a day in all, and none while its fee account holds less than 1,000 XLM, which it keeps for network fees. When either stops it, **Add funds** says so, and shows the account's address. Send the account testnet XLM or USDC from any wallet that can pay a contract address, then add it to the vault from there. That path is always open, starter XLM or not.

### Sign in again, or on another device

Open [/recover](/recover).

- **Sign in with your passkey**: tap **Sign in with passkey** and pick the passkey you made. It works on any device your passkey manager syncs it to, such as iCloud Keychain or Google Password Manager.
- **Use your recovery key**: paste the text you saved and tap **Check the key**. Veltrin reads your account's rules and checks the key is one of its signers. Then tap **Make a passkey on this device**. Your device makes a new passkey, the recovery key signs the change in your browser, and the account gives the passkey a rule of its own. From then on the new passkey signs everything alone, and any passkey you still have keeps working. Only the signature leaves your browser.

If your account was recovered on 29 Dec 2026, its two passkeys share one rule, so neither can sign alone. Paste your recovery key, tap **Check the key**, then **Let each passkey sign alone**. The key gives each passkey its own rule, and nothing else on the account changes.

**Settings** lists the passkeys that sign for your account and its recovery key, read from the chain. Remove a passkey there if you lost the device it's on. You can also replace the recovery key: the new one is added and shown first, and the old one comes off once you've saved it.

### When the app asks your passkey to sign

Inside the app, a change that needs your signature opens a sheet titled "Sign with your passkey" with what it does, such as "Pay 5.00 USDC to 0x1234…abcd". Tap **Sign with passkey** and approve the prompt. Veltrin builds the change first and opens the prompt from your tap, so Safari shows it. **Cancel** closes the sheet and signs nothing.

### If a passkey step doesn't work

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "You closed the passkey prompt, or it timed out. Nothing was signed." | The prompt was closed or waited too long. | Tap the button again and approve the prompt. |
| "This device already has a passkey for this account. Sign in with it instead." | The passkey you tried to make already exists on this device. | Go to [/recover](/recover) and tap **Sign in with passkey**. |
| "Passkeys for Veltrin work on veltrin.xyz only. Open the app there and try again." | The page isn't on veltrin.xyz, so the passkey can't be used here. | Open [veltrin.xyz](https://veltrin.xyz) and try again. |
| "This browser can't make the kind of passkey the account needs. Try Safari or Chrome." | The account needs a P-256 passkey, and this browser didn't offer one. | Use Safari or Chrome. |
| "This passkey has no Veltrin account on testnet. If you saved a recovery key, use it below." | The passkey you picked isn't the one for a Veltrin account. | Pick another passkey, or use your recovery key. |
| "This passkey no longer signs for its account. Use your recovery key to add this device again." | No rule on the account names this passkey anymore, for example because you removed it in Settings. | Use your recovery key on [/recover](/recover). |
| "Veltrin has sent all 400 testnet XLM it gives out in a day." | The day's starter XLM is gone. Your account and vault were still made. | Send testnet XLM to the account's address on **Add funds** from any wallet, or open **Add funds** tomorrow and tap **Get 20 testnet XLM from Veltrin**. |
| "Veltrin's fee account is keeping what it holds for network fees, so it isn't sending starter XLM right now." | The fee account is near its floor, so it keeps its XLM for fees. | Send testnet XLM to the account's address on **Add funds** from any wallet. |
| "That recovery key doesn't sign for this account. Check you pasted the text saved for it." | The chain doesn't list that key on the account the text names. | Paste the whole text you saved for this account. |

## Before you connect

You need three things.

- A Stellar wallet in your browser. The wallet sheet lists 14 of the 19 wallets that Stellar Wallets Kit has and puts the ones it finds in your browser first. On the **Which wallets work** page linked from [/start](/start), each wallet shows **Detected**, **Opens its own site** or **Install**. Under **Checked by Veltrin**, Varial is marked "Tested" and the others "Not tested here". A wallet marked that way may well work. It hasn't been run through Veltrin's checks yet.
- The wallet set to Testnet. Veltrin signs on testnet only and asks you to switch if your wallet says it's on another network. Albedo, Hana, LOBSTR, OneKey, Rabet and xBull don't tell the app which network they're on. With those, check it yourself. A signature made for another network is refused, and nothing is sent.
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
