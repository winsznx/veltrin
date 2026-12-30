Your vault is a contract on Stellar testnet that your Stellar account creates and owns. It holds the XLM you pledge and the USDC you keep as cash, and it's the only thing that can pay out, borrow or sell on your behalf. You create it with one transaction that you sign in your own wallet.

Each account has one vault. Its address is worked out from your account, so the app finds the same vault again from any browser once you connect the same wallet. If you only want to look around first, open [the demo vault](/demo). It needs no wallet and you can't sign anything in it.

## Before you start

You need three things.

- A Stellar wallet in your browser, such as Varial (formerly Freighter). The app connects through Stellar Wallets Kit, so the list shows the wallets it has that can sign on testnet with no extra setup. One that isn't installed shows **Install** and opens its site.
- The wallet set to Testnet. Veltrin signs on testnet only. If your wallet says it's on another network, the app stops before signing and asks you to switch. [Some wallets don't say](/docs/getting-started#before-you-connect), so check it yourself.
- A testnet account with some XLM in it. The screen says it plainly: "Your account pays the network fee in XLM." [Getting started](/docs/getting-started) covers funding a testnet account.

## Create your vault

1. Open [the app](/app). With no wallet connected, it says "Connect a wallet to see your vault". On [Create your vault](/app/vault/new) it says "Connect a wallet to create your vault" and "Your vault belongs to your Stellar account. Only that account can move money out of it." Tap **Connect wallet**.
2. The **Connect a Stellar wallet** sheet opens with "Veltrin reads your address and asks the wallet to sign each change. It never sees your keys. Testnet only." Pick your wallet and approve the connection in it. **Watch the demo vault instead** closes the sheet and opens the demo.
3. The app looks up your account's vault. If there isn't one yet, any app screen takes you to **Create your vault**.
4. Check the details. **Owner** is your account. **Vault address** is the address your vault will have, with a copy button. **Status** reads **Not created yet**. **Lends and borrows in** links to the Blend pool on stellar.expert, and **Network** reads Stellar testnet.
5. Tap **Create your vault**. The button shows "Checking it against the vault" while Veltrin's API builds the transaction, then "Waiting for your wallet".
6. Approve the transaction in your wallet. The button shows "Sending to Stellar" while the API sends it and waits for a ledger to include it.
7. Once the ledger confirms it, the app opens [Add funds](/app/fund). See [Add funds](/docs/add-funds) for what to put in first.

If Stellar accepted the transaction but no ledger has included it yet, you stay on the page. **Status** reads **Created**, a link reads "Sent as" with the transaction's hash, and the page says "Stellar accepted it and no ledger has included it yet. This page updates once it lands." An **Add funds** button sits next to the link.

The side panel, **What happens next**, lists the three steps after this one. Create the vault, add XLM, then pay or get paid.

## What you sign

The transaction your wallet shows creates one contract from Veltrin's uploaded vault code and nothing else. The API builds it and simulates it against the ledger before your wallet sees it, and it relays only a transaction it prepared, signed by the account it was built for. You have five minutes to sign before that prepared transaction expires.

The new vault starts with its settings fixed. They name you as the owner, the Blend pool it lends and borrows in, Circle's USDC, Circle's CCTP messenger, the Soroswap router it sells through, and the code it opens invoice addresses with. Nobody can point it at another pool, router or messenger later. You can read the same settings for the demo vault in its deploy record ([record](/records/deploy/vault-c8738cdd856c-CAIETK7V.json)).

Creating the demo vault charged a network fee of 83,087 stroops, which is 0.0083087 XLM, in [`7cfb298e`](https://stellar.expert/explorer/testnet/tx/7cfb298e69f5c486c7041c93785204102654e22041aca2feb0ae4da4e9f7edfa) ([record](/records/deploy/vault-c8738cdd856c-CAIETK7V.json)). An earlier vault on the same code paid 54,435 in [`c0ef905c`](https://stellar.expert/explorer/testnet/tx/c0ef905c4333cd67c5977045824c1f803a8fb5b4d8263665d4f66a484acf1b82) ([record](/records/deploy/vault-c8738cdd856c-CD557YTM.json)). Your fee can differ with the network's load. [Fees](/docs/fees) lists every fee Veltrin can charge.

## Where your vault lives

Your vault is at the address the **Vault address** row showed before you created it. It can't land anywhere else, because Stellar derives a contract's address from the account that creates it and a fixed value Veltrin uses for every vault. You'll find the address again in three places.

- **Settings**, under **Vault**, with a copy button and a **stellar.expert** link. See [Settings](/app/settings).
- **Add funds**, in the **Your vault's contract** panel. Don't send XLM to it: nothing in the contract can pledge or return XLM sent there.
- The vault card at the foot of the app's side menu, as a short address.

Veltrin has released new vault code more than once, and each version uses a different fixed value, so each gives your account a different address. When you connect, the app checks every address your account could have and opens the newest vault it finds. If your account already has one, **Create your vault** says "Your vault is ready" and "Vault" with its short address, "already belongs to" your account, then "Each account has exactly one." Tap **Open your vault**.

Your XLM and any debt sit in the Blend v2.1 pool `CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM`, in the vault's name and not yours. Blend's official v2.1 factory deployed that pool, and Blend's official testnet backstop backs it. A gate run checked that the vault owns its Blend collateral and debt ([record](/records/gate-zero/G0.2.json)). [Contracts](/docs/contracts) lists the vault code and the pool, and [Official sources](/docs/official-sources) shows where each third-party address came from.

## Only your account can move money out

Paying out, borrowing, selling, repaying, withdrawing, changing your income rule and opening an invoice address all need your account's signature. The one call anyone can make is the split of an invoice's income, and it can only send that money to your debt, your reserve or you ([record](/records/gate-zero/G0.7.json)). A stranger's attempt to withdraw cash from the earlier demo vault was sent to testnet as a real transaction and failed in [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82), leaving the vault's cash, reserve and rule as they were ([record](/records/refusals/vault-c8738cdd856c.json)).

Your wallet's key is the vault's only key. If you lose it, nothing in Veltrin can get the vault back, and anyone who has it can empty the vault. [Security](/docs/security) covers what the API and the worker can and can't do.

Disconnecting in **Settings** only makes this browser forget the wallet. Your vault and anything already sent stay as they are.

## If it doesn't go through

Nothing reaches Stellar until you approve in your wallet, so a refusal before that point leaves no trace. When a message comes from Veltrin's API, the app shows the API's own sentence with its first letter capitalized. [What happens when something fails](/docs/when-something-fails) covers refusals across the whole app.

### In your wallet

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "You closed the wallet without signing. Nothing was sent." | You closed or declined the wallet's prompt. | Tap **Create your vault** again when you're ready. |
| "Your wallet is set to another network. Switch it to Testnet and sign again." | The wallet is on mainnet or another network, so the app didn't ask it to sign. | Switch the wallet to Testnet and tap **Create your vault** again. |
| "That wallet isn't available in this browser. Install it or pick another." | The wallet you picked isn't installed or can't be reached here. | Install it, or pick another wallet in **Connect a Stellar wallet**. |
| "The wallet said:" followed by the wallet's own message | The wallet refused for a reason of its own. | Read its message, fix what it names, and try again. |

### From Veltrin

| What the screen says | What it means | What to do |
| --- | --- | --- |
| "Your vault couldn't be looked up" | The app couldn't ask the API which address your account's vault has. The reason shows underneath. | Tap **Try again**. |
| "This account already has a vault on the current code" | A vault on the current code already exists at your address. | Open [the app](/app). It opens your vault. |
| "The network would refuse this right now. Check the amount and try again" | The API simulated the deployment against the ledger and it would fail, so it didn't hand you anything to sign. | Check that your account exists on testnet and holds XLM for the fee, then try again. |
| "This transaction wasn't prepared here or has expired. Ask for a new one" | More than five minutes passed before you signed, or this exact transaction was already sent. | Tap **Create your vault** again for a fresh transaction. |
| "The transaction differs from the one that was reviewed" | What came back from your wallet isn't the transaction the API built, so it wasn't sent. | Tap **Create your vault** again and approve the transaction without changing it. |
| "The vault's owner did not sign it" | The signature came from a different account than the one you connected. | Sign with the account shown under **Owner**, or connect the other account instead. |
| "A fee-bump transaction is not accepted" | The wallet wrapped the transaction in a fee bump. Veltrin only relays the transaction it built. | Sign the plain transaction. |
| "The network did not accept it. Nothing changed. Ask for a new transaction and try again" | Stellar refused the transaction when the API sent it. | Tap **Create your vault** again. |
| "The network ran it and it failed, so nothing changed. Transaction" followed by its hash | A ledger ran the transaction and it failed. The network fee is spent, but no vault was created. | Open the hash on stellar.expert to see why, then try again. |
| "Too many requests. Try again in" followed by a number of seconds | The API allows a burst of 6 requests that write, then 12 a minute from each client. | Wait the seconds it names. |
| "Stellar's RPC is busy. Try again in a few seconds" | The API couldn't reach Stellar's RPC to build or check the transaction. | Wait a few seconds and try again. |
| "Veltrin's server can't be reached. Check your connection and try again." | The app got no answer from the API. | Check your connection. [Status](/status) shows whether the API is up. |

If you're watching the demo vault, **Create your vault** says "The demo vault already exists" and offers **Open the demo vault**. Disconnect the demo in **Settings** with **Stop watching**, then connect your own wallet.
