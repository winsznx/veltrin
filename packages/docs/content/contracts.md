Veltrin has three Soroban contracts on Stellar testnet. The vault holds one owner's collateral, debt and cash, pays out through Circle CCTP, and divides incoming payments by the owner's rule. The collection is a receiving address for one invoice, which only its vault can empty. The vault policy lets a smart account's scheduler key call one vault function within limits, and it's new and not audited. Everything else a vault touches belongs to someone else: Blend's pool, Circle's USDC and CCTP contracts, and Soroswap's router.

This page lists the contracts' code hashes and deployments, every public function with who may call it, the events and errors, and the third-party contracts they call. Every address links to stellar.expert on testnet.

## Code hashes

Every new vault runs the same uploaded code, and so does every collection. The hash is the SHA-256 of the wasm, as the network stores it.

| Contract | Wasm hash |
|---|---|
| Vault | `c8738cdd856c2b05e114edad99ed656c81bf1d7ff415dfdb5ee6866f7b585724` |
| Collection | `dba4f5e1cbac9d4dd36f06abafd29f4cc485f6e078ae2dc004aa90b74afb8ad6` |
| Vault policy | `674f0e4400327d736f78fd64b628abc56a433f80bfa4f175b6d411e97aad781c` |

All three are built with `pnpm build:contracts` and Stellar CLI 30.0.1. The deploy script refuses to deploy if the build gives other hashes. The vault code was uploaded in transaction [`b9c5f091`](https://stellar.expert/explorer/testnet/tx/b9c5f0914db58de3400ce2d01afda0e4d8bb5f7117ac58dae0c8ef554e7745af), recorded in [deploy/vault-c8738cdd856c.json](/records/deploy/vault-c8738cdd856c.json).

Older vaults still run older code, and the API serves them too:

| Code | Wasm hash | What's different |
|---|---|---|
| `15cc1aa8` | `15cc1aa8b5f4e9a88d2144f3011eef94df2ef739a11e6c693e2e20bab4385094` | The first code whose sale worked on chain. It counts what a collection reports having swept instead of its own balance change, and publishes no events for the owner's own changes |
| `d5286a90` | `d5286a90cc605fb082c4143f29660c2c6743d66f1c55bccf2f6a4db015bc6821` | Every sale fails on chain, because its build read the vault's USDC balance between authorising the router's transfer and the swap. The API serves it for everything but the sale |
| `784bc0ba` | `784bc0baf173d686b4b70028eeefa3bef76c9ad19b0bf48e158f058db6406975` | The first code. It has no sale, and its repayment cap applies to each `allocate` call rather than to each invoice. Its collections run `cc935379abd51cfb9cbd29419527d5833242b7b96a7be72f7aa2144abcc27265` |

## Deployed contracts

| Contract | Address | Code | Record |
|---|---|---|---|
| Demo vault, on the official Blend v2.1 pool | [`CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X`](https://stellar.expert/explorer/testnet/contract/CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X) | `c8738cdd` | [deploy/vault-c8738cdd856c-CAIETK7V.json](/records/deploy/vault-c8738cdd856c-CAIETK7V.json) |
| Earlier demo vault, on the self-deployed Blend v2.1 pool, emptied | [`CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX`](https://stellar.expert/explorer/testnet/contract/CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX) | `c8738cdd` | [deploy/vault-c8738cdd856c-CBQNWCZU.json](/records/deploy/vault-c8738cdd856c-CBQNWCZU.json), [demo/leave-retired-pool-CBQNWCZU.json](/records/demo/leave-retired-pool-CBQNWCZU.json) |
| Its first invoice address | [`CCFB5OAZ2NTQPMU4AFBC464EWSTEKBH46AGCAJZUIPQL5B67VHXSFK36`](https://stellar.expert/explorer/testnet/contract/CCFB5OAZ2NTQPMU4AFBC464EWSTEKBH46AGCAJZUIPQL5B67VHXSFK36) | `dba4f5e1` | [deploy/vault-c8738cdd856c-CBQNWCZU.json](/records/deploy/vault-c8738cdd856c-CBQNWCZU.json) |
| Demo vault before that, on Blend v2, emptied | [`CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6`](https://stellar.expert/explorer/testnet/contract/CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6) | `c8738cdd` | [deploy/vault-c8738cdd856c.json](/records/deploy/vault-c8738cdd856c.json), [demo/leave-retired-pool-CDAXBRMA.json](/records/demo/leave-retired-pool-CDAXBRMA.json) |
| Its first invoice address | [`CA7TSMIIM6WHRRXVJ6GA7HC5BUGBE6YAXWOJERJ5DXE2A5EDGMESDYCG`](https://stellar.expert/explorer/testnet/contract/CA7TSMIIM6WHRRXVJ6GA7HC5BUGBE6YAXWOJERJ5DXE2A5EDGMESDYCG) | `dba4f5e1` | [deploy/vault-c8738cdd856c.json](/records/deploy/vault-c8738cdd856c.json) |
| Vault policy | [`CDG6ENVTAUQPJLERJMSI7SG3KGLVPLX23PBK2W42KFTGVYT6AFWEOH36`](https://stellar.expert/explorer/testnet/contract/CDG6ENVTAUQPJLERJMSI7SG3KGLVPLX23PBK2W42KFTGVYT6AFWEOH36) | `674f0e44` | [deploy/vault-policy-674f0e440032.json](/records/deploy/vault-policy-674f0e440032.json) |
| Vault for the settlement reruns | [`CD557YTMPUSJ4JYIHJ6Q3S4FHVWMBCL6QB46CTO64P2DIDU67XQ35OTN`](https://stellar.expert/explorer/testnet/contract/CD557YTMPUSJ4JYIHJ6Q3S4FHVWMBCL6QB46CTO64P2DIDU67XQ35OTN) | `c8738cdd` | [deploy/vault-c8738cdd856c-CD557YTM.json](/records/deploy/vault-c8738cdd856c-CD557YTM.json) |
| Selling vault, retired on Blend v2, still owing about 2 USDC there | [`CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT`](https://stellar.expert/explorer/testnet/contract/CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT) | `15cc1aa8` | [deploy/vault-15cc1aa8b5f4.json](/records/deploy/vault-15cc1aa8b5f4.json) |
| Retired vault that can't sell, on Blend v2, with XLM pledged and no debt | [`CB37XSPUBCSSC7YP7QE3FANYIYOHUC3PMWIQ66BY6VX2DAKAXWOVL23A`](https://stellar.expert/explorer/testnet/contract/CB37XSPUBCSSC7YP7QE3FANYIYOHUC3PMWIQ66BY6VX2DAKAXWOVL23A) | `d5286a90` | [deploy/vault-d5286a90cc60.json](/records/deploy/vault-d5286a90cc60.json) |
| First demo vault, retired on Blend v2, still owing about 21 USDC there | [`CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR`](https://stellar.expert/explorer/testnet/contract/CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR) | `784bc0ba` | Recorded in the gate-zero runs on Blend v2, such as [v2/gate-zero/G0.2.json](/records/v2/gate-zero/G0.2.json) |

Each deploy record holds the wasm hashes, the commit and CLI they were built with, the upload and deploy transactions, the vault's config and its first invoice address.

## How a vault is deployed

The owner's own account deploys the vault, with a fixed salt, `sha256("veltrin vault 6")`, which is `3d8fc2d1810f857afcb70d361ce81f91b74ed87fde994dafcb9a7e969b6b212d`. A Stellar contract's address follows from its deployer and salt, so every account has exactly one vault address on the current code, and anyone can work it out without a registry. `GET /accounts/:account/vault` returns it. The salt changed with each code an owner may already hold a vault of, and with each pool new vaults moved to, so an owner of an older vault can still open one on the current code and pool.

The constructor stores the vault's config once:

| Field | Value on the demo vault |
|---|---|
| `owner` | The account that signs for the vault, `GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT` |
| `pool` | The Blend v2.1 pool, `CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM` |
| `usdc` | Circle's USDC, `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `messenger` | Circle's CCTP token messenger, `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` |
| `router` | Soroswap's router, `CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD` |
| `collection_wasm` | The collection code it opens invoice addresses with, `dba4f5e1cbac9d4dd36f06abafd29f4cc485f6e078ae2dc004aa90b74afb8ad6` |

No function changes the config afterwards, and the vault has no upgrade function. There's no admin. The API refuses to serve a vault that runs code it doesn't know or names another pool, USDC or messenger.

Each invoice address is deployed by its vault, with the salt `sha256("veltrin invoice <invoice id>")`, so it also follows from the vault and the invoice and can only be opened once.

## Who may call what

The vault calls `require_auth` on the owner in its config for every function that moves money or changes settings. Anyone may call the reads, and anyone may call `allocate`, because nothing a caller passes changes where the money goes. Amounts are in Stellar's smallest unit, seven decimals.

### Reads

| Function | Returns |
|---|---|
| `config()` | The config above |
| `rule()` | The income rule, or nothing if none is set |
| `paused()` | Whether the rule is paused |
| `reserve()` | The USDC held back as reserve |
| `cash()` | USDC in the vault outside the reserve |
| `debt()` | What the vault owes the pool now, interest included |
| `collection(invoice)` | The invoice address for a 32-byte invoice key |
| `repaid(invoice)` | What allocations have repaid for that invoice so far |

### Owner only

| Function | What it does |
|---|---|
| `set_rule(rule)` | Sets the income rule: `repay_bps`, `reserve_bps` and `max_repay`, the most one invoice may repay. The two shares may total at most 10,000 basis points |
| `set_paused(paused)` | Pauses or resumes the rule. While paused, `allocate` refuses and income waits in its invoice address |
| `deposit(asset, amount)` | Moves collateral from the owner into the Blend pool as the vault's collateral |
| `withdraw(asset, amount)` | Takes collateral out of the pool, subject to its health check, and sends the owner what the pool released |
| `borrow(amount)` | Borrows USDC from the pool into the vault's cash |
| `repay(amount)` | Repays up to `amount` from cash, never more than is owed. Returns what it repaid |
| `pay_out(payout)` | Burns cash through Circle CCTP for delivery on another chain |
| `borrow_and_pay_out(borrow, payout)` | Borrows and burns in one call, so a failed payment leaves no debt behind |
| `sell(sale)` | Takes collateral out of the pool and swaps it for USDC on Soroswap, never for less than `sale.min_out` |
| `sell_and_pay_out(sale, borrow, payout)` | Sells, borrows the rest if `borrow` is above zero, and burns, all in one call. If any step fails, nothing is sold, borrowed or sent |
| `withdraw_cash(amount)` | Sends cash, never the reserve, to the owner |
| `release_reserve(amount)` | Turns part of the reserve back into cash |
| `open_collection(invoice)` | Deploys the invoice's receiving address and returns it |
| `recover(invoice, asset)` | Sends whatever an invoice address holds to the owner, bypassing the rule |

A payout names `amount`, `max_fee`, the CCTP `domain`, the 32-byte `recipient`, and `forward`, which asks Circle's forwarding service to submit the mint on the destination chain. Both amounts must be whole CCTP units, since CCTP carries six decimals and Stellar USDC seven. The vault approves the messenger for the amount for 50 ledgers, burns at standard finality, and leaves the destination mint open to any caller, so delivery never depends on one relayer.

### Anyone

| Function | What it does |
|---|---|
| `allocate(invoice)` | Empties the invoice address into the vault and applies the owner's rule to what arrived: repay, reserve, and the rest to the owner. The repayment is capped by the debt and by what the invoice has left of `max_repay`. If the owner can't receive USDC, their share stays in the vault as cash. Returns the split |

The vault divides what its own balance gained, never the amount the collection reports. Calling `allocate` after each payment or once after several gives the same total repayment, because the cap counts what the invoice repaid before. An invoice left with exactly one stroop of its cap is a corner case: the pool refuses so small a repayment, so `allocate` fails for that invoice until the owner changes the rule. [Your income rule](/docs/your-income-rule) explains the rule from the owner's side.

### The collection

| Function | Who may call | What it does |
|---|---|---|
| `vault()` | Anyone | The vault that deployed it |
| `sweep(asset)` | Only its vault | Moves its full balance of `asset` to the vault and returns the amount |

A collection extends its own storage on every sweep, so an invoice address stays alive while it's used.

## Events

Each event's first topic is its name. The remaining topics are listed in order.

| Event | Topics | Data | Published by |
|---|---|---|---|
| `paid_out` | `domain`, `recipient` | `amount`, `borrowed`, `sold` | `pay_out`, `borrow_and_pay_out`, `sell_and_pay_out` |
| `sold` | `asset` | `amount`, `received` | `sell`, `sell_and_pay_out` |
| `allocated` | `invoice` | `received`, `repaid`, `reserved`, `released`, `kept` | `allocate` |
| `recovered` | `invoice`, `asset` | `amount` | `recover`, when it moved anything |
| `rule_set` | | `rule` | `set_rule` |
| `pause_set` | | `paused` | `set_paused` |
| `deposited` | `asset` | `amount` | `deposit` |
| `withdrawn` | `asset` | `amount`, what the pool released | `withdraw` |
| `borrowed` | | `amount` | `borrow` |
| `debt_repaid` | | `amount`, what was really repaid | `repay` |
| `reserve_released` | | `amount`, `reserve` left | `release_reserve` |
| `cash_withdrawn` | | `amount` | `withdraw_cash` |

`kept` in `allocated` is the part of `released` that stayed in the vault because the owner couldn't receive it. The worker reads `paid_out` to follow payouts the owner signed outside the app, which is how they show up in a vault's activity.

## Errors

A refused call fails the whole transaction, so nothing changes. Each error has a test that hits it. The ones a call can reach without changing the vault were also sent to testnet as real transactions against the earlier demo vault, which runs the same code, recorded in [refusals/vault-c8738cdd856c.json](/records/refusals/vault-c8738cdd856c.json).

| Code | Error | When | Failed on testnet |
|---|---|---|---|
| 1 | `InvalidAmount` | An amount is zero or negative, including a negative borrow in a sale mix | [`ecc2d25b`](https://stellar.expert/explorer/testnet/tx/ecc2d25bf6cd87334b68b49a5913c96b0cc0e9ebc3bfe83d5424cb0cc980833c) |
| 2 | `InvalidRule` | The shares total over 10,000 basis points, or the cap is negative | [`7c46eb46`](https://stellar.expert/explorer/testnet/tx/7c46eb46c372e3e813e963ad5655f083505296c99460a51b99b34570f79e778d) |
| 3 | `RuleNotSet` | `allocate` on a vault with no rule | Test only |
| 4 | `RulePaused` | `allocate` while the rule is paused | Test only |
| 5 | `NothingToAllocate` | `allocate` on an empty invoice address | Test only |
| 6 | `InsufficientCash` | A payout, repayment or withdrawal needs more cash than the vault holds outside its reserve | [`be2d0427`](https://stellar.expert/explorer/testnet/tx/be2d04275877a1bcefcb4a6734286b11577e65caffc1768d4925c012e1a867f7) |
| 7 | `InsufficientReserve` | Releasing more than the reserve | [`6b3027b7`](https://stellar.expert/explorer/testnet/tx/6b3027b709a3f40b878e3d526c9cffb5e5f717d327ddc04d8266cd3b1448df5c) |
| 8 | `NotCctpPrecision` | A payout amount or fee isn't a whole CCTP unit | [`96367901`](https://stellar.expert/explorer/testnet/tx/96367901e8eed7816f334318fdbf732fe7e9906c241cbc67f714c3d82e656f6a) |
| 9 | `InvalidSale` | Selling USDC, a sale with no floor, or a swap that returned less than the floor | [`dea8b3fe`](https://stellar.expert/explorer/testnet/tx/dea8b3fe52838740826d0be7b42b4dcd0a1eaf1de2a4eda17ffe9e0e615f957b) |

A call from anyone but the owner fails the host's own auth check rather than a vault error, as a stranger's `withdraw_cash` did in [`1dfd9202`](https://stellar.expert/explorer/testnet/tx/1dfd9202fb963aca2194ec9f4fb5079cf958b0c91ce4b3ee8f054fffd4b10f82). The three test-only errors need a vault with no rule, a paused rule or an empty invoice address, and simulation refuses those calls before they can be sent.

The pool and the messenger have their own errors, which reach the vault's caller as they are. A borrow past the pool's health limit fails with `Error(Contract, #1205)`, which Blend calls `InvalidHf`, as [payments/credit-limit.json](/records/payments/credit-limit.json) recorded. See [Prices and health](/docs/prices-and-health).

## The vault policy

The vault policy is a policy for OpenZeppelin's smart account, `stellar-accounts` v0.8.0. It's new Veltrin code and it has not been audited. Its source is `contracts/stellar/vault-policy/src/lib.rs`.

A smart account owns a vault the way an account does, and its owner key, such as a passkey, signs for it. The policy lets the account hand one narrow job to a second key, the scheduler, so a schedule can pay without the owner signing each run. The owner signs once, to add a context rule scoped to calls to the vault, with the scheduler as its only signer and the policy installed on it with its limits. After that the scheduler can make the one call the limits allow, and nothing else.

| Schedule | The scheduler may call | The policy refuses |
|---|---|---|
| `PayOut` | The vault's `pay_out` | Another recipient or CCTP domain, an amount over the cap, a fee limit over the cap, a payment before `not_before` or before the period has passed since the last one |
| `Repay` | The vault's `repay` | An amount over the cap, a repayment before `not_before` or before the period has passed since the last one |

Every other vault function, a call to another contract, and a call the scheduler didn't sign are refused. The policy has no admin and no upgrade. It keeps one record for each smart account and context rule, and only that account can write it.

To revoke a schedule, the owner removes its whole context rule with `remove_context_rule`, which uninstalls the policy with it. Veltrin never uses `remove_policy` for that. Removing only the policy would leave the scheduler a signer of a rule scoped to the vault with no policy on it, and the account lets such a rule's signers make any call to the vault alone. A test in `contracts/stellar/vault-policy/src/test_account.rs` shows both, and Veltrin's fee relay refuses to pay for a `remove_policy` call.

Circle's forwarder keeps the whole fee limit a payment allows, so a scheduler should pass Circle's fee quote as each payment's `max_fee`, not the policy's fee cap. The cap is only the most the policy accepts.

### On testnet

The payments and repayments below were sent. Each refusal is the network's answer to a simulation of the signed call, with its own checks on, and was never sent.

Each run here used a vault on the Blend pool from Blend's official v2.1 factory. The first two were on 28 Dec 2026, and the third and fourth on 30 Dec 2026. The first used a fresh smart account with an Ed25519 owner key standing in for a passkey, and a vault that account owns. The owner key added one rule with the policy, a 1 USDC cap and a two-minute period, for payments to Base Sepolia, in [`66044c76`](https://stellar.expert/explorer/testnet/tx/66044c76c0232eae4154d1471ba719cec8ee854a7e3a3e949b0a4074640a3c75) ([record](/records/policy/vault-policy-674f0e440032.json)).

| Step | Result |
|---|---|
| Two payments a period apart, signed by the scheduler key alone | Both paid, [`f5713d99`](https://stellar.expert/explorer/testnet/tx/f5713d99b0ffbeaa944a0c404e57884146aa9dccdcb9068f7b0dfa8d2cffcb40) and [`ba68ecb9`](https://stellar.expert/explorer/testnet/tx/ba68ecb93774abfe1f4c59e4c75941e6985218d5828bb2dffa3213bf6e69ecbf), and Circle's forwarder minted both on Base |
| A payment over the cap | Refused, `AmountOverCap` (4118) |
| A payment to another address | Refused, `WrongRecipient` (4115) |
| A payment to another chain | Refused, `WrongDomain` (4116) |
| A fee limit over the cap | Refused, `FeeOverCap` (4120) |
| A payment before the period had passed | Refused, `PeriodNotElapsed` (4122) |
| Another vault function | Refused, `WrongFunction` (4112) |
| The next payment after the owner key removed the rule, in [`b7e6c737`](https://stellar.expert/explorer/testnet/tx/b7e6c7374504dc3a276bbbd0291cc494eac89a804d4288fb9a7e44d50750df1f) | Refused by the account, `ContextRuleNotFound` (3000) |

A second run installed the `Repay` schedule, the scoped signer automatic repayment runs under. A fresh smart account's vault borrowed 1 USDC against 30 XLM, and the owner key added a rule with a 0.3 USDC cap and a two-minute period in [`f386feaa`](https://stellar.expert/explorer/testnet/tx/f386feaaab6a0187c6b95519e6dabb06094b8ea9d15aed0478e7071dd82ec260) ([record](/records/policy/vault-policy-repay-674f0e440032.json)).

| Step | Result |
|---|---|
| A repayment up to the cap, signed by the scheduler key alone | Repaid in [`cbae9ee2`](https://stellar.expert/explorer/testnet/tx/cbae9ee2ce4d7b2823c7f4df7b157a85f7fc3ae269718cb7983db0671a8ff36b). The vault's cash went from 1.1 to 0.8 USDC, and its debt in the pool from 10,000,000 shares to 7,000,001 |
| A repayment over the cap | Refused, `AmountOverCap` (4118) |
| Another vault function, `withdraw_cash` | Refused, `WrongFunction` (4112) |
| A second repayment before the period had passed | Refused, `PeriodNotElapsed` (4122) |
| The next repayment after the owner key removed the rule, in [`b72cc808`](https://stellar.expert/explorer/testnet/tx/b72cc808db211aff9525d24cf413baf314bb20e691cc4a3d3062f1a4895a724a) | Refused by the account, `ContextRuleNotFound` (3000) |

In both runs the refusals were simulated with the signatures they would carry and never sent. The account reports only that authorization failed, and the policy's code is in the simulation's diagnostic events. A throwaway key paid every fee, with no relayer.

A third run went through what's deployed: the API built the rule, and Veltrin's worker repaid on its own with its scheduler key. A fresh smart account's vault borrowed 1 USDC against 30 XLM. The owner key asked the API for a 0.3 USDC daily cap, signed the `add_context_rule` call the API returned, and sent it through the API's fee relay in [`8772730d`](https://stellar.expert/explorer/testnet/tx/8772730dabb3283a0df6deacc403528d391913afcd3bcf6f0b44688c100f9790) ([record](/records/policy/automatic-repayment-674f0e440032.json)).

| Step | Result |
|---|---|
| The API turns the rule on | Only once the chain showed the cap, a one-day period, the vault and the worker's scheduler key |
| The worker repays, with no signature from the owner | Repaid 0.3 USDC in [`f7ab6ee3`](https://stellar.expert/explorer/testnet/tx/f7ab6ee3fd4b60cb0acfc7f3fb1fb2bb9c542c83dd1935f76c8dc1e1dca6cd09), signed by the scheduler key alone and paid for by the fee relay. The vault's cash went from 1.1 to 0.8 USDC, and its debt in the pool from 9,999,702 shares to 6,999,792 |
| The owner revokes the rule | `remove_context_rule` through the relay in [`b766ef77`](https://stellar.expert/explorer/testnet/tx/b766ef77246c17c4872866e36b649deefa2d1ae70726972392abe564bee9c2f2), and the API dropped the rule |

A fourth run put a weekly payout schedule on a smart account's vault through what's deployed, paying 1 USDC to Base Sepolia from the vault's cash ([record](/records/policy/scheduled-payout-rule-674f0e440032.json)).

| Step | Result |
|---|---|
| A schedule that could borrow or sell | Refused by the API with 422: a passkey account's schedule pays from the vault's cash only |
| The owner signs the schedule's rule | `add_context_rule` through the relay in [`88e6e395`](https://stellar.expert/explorer/testnet/tx/88e6e395c57d718a12a1181c9ac3094cab1210913cdc9efbcfeff85a5867f9fc). The API listed the schedule only once the chain showed the recipient, chain, amount, fee, period, vault and scheduler key it asked for |
| The worker pays the first run, with no signature from the owner | Burned 1.05265 USDC in [`328429cf`](https://stellar.expert/explorer/testnet/tx/328429cf7e9f1ca430713712c5b626df4c81369566d3c2a193dd2a74f6859f66), signed by the scheduler key alone and paid for by the fee relay. 1.000000 arrived on Base in [`0x90991827`](https://sepolia.basescan.org/tx/0x909918279a3429965c6595ddc83996a401332cb8bf33eb34d886995fb6e8fca8), and the receipt names the schedule and the run's date |
| The owner cancels it | `remove_context_rule` through the relay in [`52cc89c0`](https://stellar.expert/explorer/testnet/tx/52cc89c006a6e04e278a9467f0b8889de4b6645b76648411812f17492ce54bc4), and the API showed it cancelled with no runs to come |

The third and fourth runs called the API directly. In the web app, a passkey owner sets the repayment cap on `/app/rules` and adds a schedule's rule on the [Scheduled](/docs/scheduled-payments) page.

### Policy errors

| Code | Error | When |
|---|---|---|
| 4100 | `AlreadyInstalled` | The rule already has a schedule from this policy |
| 4101 | `NotInstalled` | The rule has no schedule from this policy |
| 4102 | `RuleNotScopedToVault` | The rule isn't scoped to calls to exactly the schedule's vault |
| 4103 | `SchedulerNotInRule` | The scheduler isn't one of the rule's signers |
| 4104 | `InvalidMaxAmount` | The amount cap is zero or less |
| 4105 | `InvalidMaxFee` | The fee cap is below zero |
| 4106 | `InvalidPeriod` | The period is zero |
| 4110 | `NotAContractCall` | What's being authorized isn't a contract call |
| 4111 | `WrongContract` | The call isn't to the schedule's vault |
| 4112 | `WrongFunction` | The call is to another vault function |
| 4113 | `SchedulerNotAuthenticated` | The scheduler didn't sign |
| 4114 | `InvalidArguments` | The call's arguments aren't the one argument the function takes |
| 4115 | `WrongRecipient` | The payment goes to another recipient |
| 4116 | `WrongDomain` | The payment goes to another CCTP domain |
| 4117 | `AmountNotPositive` | The amount is zero or less |
| 4118 | `AmountOverCap` | The amount is over the cap |
| 4119 | `FeeNegative` | The fee limit is below zero |
| 4120 | `FeeOverCap` | The fee limit is over the cap |
| 4121 | `TooEarly` | The call comes before `not_before` |
| 4122 | `PeriodNotElapsed` | The period hasn't passed since the last call let through |
| 4123 | `PeriodOverflow` | The last call's time plus the period is past the largest timestamp, so no later call can be let through |

## Third-party contracts

| Contract | Address | How Veltrin uses it |
|---|---|---|
| Blend v2.1 pool | [`CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM`](https://stellar.expert/explorer/testnet/contract/CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM) | Holds every new vault's collateral and lends it USDC. The vault calls `submit`, `get_positions` and `get_reserve` |
| Blend v2.1 pool, self-deployed and retired | [`CDTNXULE7FLUTTCHDUN6ZPY5T2F4DUSLHDTCKUP45QYZGRGWWB6H4ALV`](https://stellar.expert/explorer/testnet/contract/CDTNXULE7FLUTTCHDUN6ZPY5T2F4DUSLHDTCKUP45QYZGRGWWB6H4ALV) | Holds what the vaults made on it still have there. They repay and withdraw, and borrow nothing new |
| Blend v2 pool, retired | [`CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW`](https://stellar.expert/explorer/testnet/contract/CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW) | Holds what the vaults made before 28 Dec 2026 still have there. They repay and withdraw, and borrow nothing new |
| Circle USDC | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | The vault's cash. The vault and collections call `balance`, `transfer` and `approve` |
| XLM | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) | The collateral the app offers |
| CCTP token messenger | [`CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`](https://stellar.expert/explorer/testnet/contract/CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP) | Burns a payout. The vault calls `deposit_for_burn_with_hook` or `deposit_for_burn` |
| CCTP message transmitter | [`CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY`](https://stellar.expert/explorer/testnet/contract/CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY) | Sends a payout's message and receives incoming ones. The vault doesn't call it directly |
| CCTP forwarder | [`CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ`](https://stellar.expert/explorer/testnet/contract/CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ) | Receives income from Base, Arbitrum, Ethereum or Polygon and forwards it to the invoice address named in the burn's hook data. Veltrin's worker calls `mint_and_forward` on it, and anyone holding Circle's attestation can |
| Soroswap router | [`CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD`](https://stellar.expert/explorer/testnet/contract/CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD) | Sells collateral. The vault calls `router_pair_for` and `swap_exact_tokens_for_tokens` |
| Soroswap XLM and USDC pair | [`CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS`](https://stellar.expert/explorer/testnet/contract/CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS) | Where a sale's XLM goes. The vault authorises exactly one transfer to it for each sale |

New vaults use a pool that Blend's official v2.1 factory deployed, backed by Blend's official testnet backstop with BLND:USDC LP tokens the Blend team sent for it. Veltrin administers the pool. [Blend v2.1 on testnet](#blend-v2-1-on-testnet) lists its contracts and the transactions that set it up. The pool lends Circle's testnet USDC, which CCTP can burn, and its oracle is Blend's oracle-aggregator over Reflector, so the API checks its prices against RedStone before it lends.

The vaults before it used Veltrin's own deployment of Blend v2.1's contracts, `CDTNXULE…`, from before the official backstop could be funded. The retired v2 pool isn't one Blend runs. Blend's official v2 factory deployed it, in transaction [`e0c6be31`](https://stellar.expert/explorer/testnet/tx/e0c6be314bcb13286c629223e90d8d5f29773ff397ae6db78750112f646535ae), for a third party who administers it and runs the mock oracle that prices it. [Official sources](/docs/official-sources) lists where each address came from.

On the EVM side, payouts land through Circle's USDC, `TokenMessengerV2` and `MessageTransmitterV2` on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. `GET /chains` returns those addresses, and [Chains and testnet](/docs/chains-and-testnet) explains which directions each chain is proven for.

## Tests against Blend's and Circle's code

The vault's main tests use stand-ins for the pool, the messenger and the router. A second set runs the vault against the code Blend and Circle really run on testnet. `pnpm test:contracts` first runs `scripts/fetch-testnet-wasm.ts`, which fetches each contract by its pinned wasm hash and stops if testnet returns anything else. Each test checks the hash again before it loads the code.

| Code | Pinned wasm hash | Ran at |
|---|---|---|
| Blend pool | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | `CB5IEISP...`, and `CAPBMXIQ...` before it, since v2 and v2.1 pools run the same code |
| Blend v2.1 pool factory | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | `CBZXXYZK...` |
| Blend v2.1 backstop | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | `CBGSFY6N...` |
| Comet v1.1 | `d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687` | `CBHZQXQF...` |
| Blend's mock oracle | `66c0b87b5eb481be594175d59e66ec9a9ac8945be0fec4e09f6c28bf7a1708be` | `CCBTMXJW4BCEX2YCCOHQ5RX2C5CS6U4FZAYXFAL7LCB7GSAIHYVW4QLE` |
| CCTP token messenger | `a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe` | `CDNG7HXA...` |
| CCTP message transmitter | `8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614` | `CBJ6MTCK...` |

The tests, in `contracts/stellar/vault/src/test_testnet_code.rs`:

- `blends_pool_takes_the_vaults_collateral_lends_against_it_and_releases_it_once_repaid`
- `blends_pool_refuses_a_loan_its_own_health_check_wont_cover`
- `circles_messenger_burns_a_payout_and_its_transmitter_sends_the_message`
- `circles_messenger_refuses_a_payout_to_a_domain_it_doesnt_know`

Only Blend's backstop is a stand-in there, because the pool asks it whether enough is staked to lend. A third set, in `contracts/stellar/vault/src/test_blend_v21.rs`, runs Blend v2.1's own factory, backstop and Comet code too. It sets up a pool the way Veltrin's v2.1 pools were set up and checks each step of the way to active: an empty backstop and an admin shortcut are refused, 99 of the 100 LP tokens the threshold needs leave the pool on ice, 100 make it active, and the vault then borrows, repays and withdraws there.

## Blend v2.1 on testnet

Veltrin's pool sits on Blend's official v2.1 testnet deployment. Blend's official v2.1 pool factory deployed it, and Blend's official testnet backstop backs it, with 500 BLND:USDC LP tokens the Blend team sent the pool's admin for this backstop. [blend/official-pool-v2.1.json](/records/blend/official-pool-v2.1.json) records each address, its hash and all 9 transactions.

| Contract | Address | Wasm | Whose |
|---|---|---|---|
| Lending pool | `CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM` | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | Deployed by Blend's official factory. Veltrin is its admin |
| Pool factory | `CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS` | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | Blend's official v2.1 factory, the one its backstop stores |
| Backstop | `CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI` | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | Blend's official testnet backstop, the one Blend's app ships with |
| Backstop's Comet pool | `CBHZQXQFXPSQSG7DP5GKM6WQ6GOLNDKJNDY2OCPU3GDFE27OXUF6JIBV` | `d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687` | Blend's BLND:USDC pool |
| Emitter | `CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | Blend's |
| Oracle-aggregator, over Reflector | `CC3HDO7LLSKTRECNDTDROK7HY6ODAWUTJZL6WWCMO5PA5SHLTPSOASQB` | `41df04894bf2d8291492326f7a6ab9c90a90cc9828e31990ce8aeeab42680bfd` | Deployed by Veltrin from Blend's v2.0.0 release. Its admin is its own address, so no key can change it |

The pool and its reserves copy Blend's own Testnet v2.1 pool `CB3447A4…`: Circle USDC and XLM with the same factors and rates, and 10% of interest to the backstop. blend-utils' own scripts, at commit `b05242d`, ran each step: `setupPool`, `setupReserve`, `fund-backstop`, `set-status` and `update-status`. The 500 LP tokens went into the backstop for this pool, worth 212,605.36 BLND and 6,208.79 of Blend's own test USDC, which isn't Circle's, over Blend's threshold of `floor(blnd)^4 x floor(usdc) >= 10^25` in whole tokens. The pool reached active through that deposit and then `update_status`: `set_status(3)` once and then `update_status` to active, which matches Blend's own test setup.

### The self-deployed pool, retired

Before the official backstop could be funded, vaults used Veltrin's own deployment of Blend v2.1's contracts, from Blend's own code. It isn't part of Blend's official testnet deployment. Its vaults repay and withdraw there and borrow nothing new, and its runs are kept under `evidence/v2.1-self-deployed/`. Every contract runs the same wasm, byte for byte, as Blend's own v2.1 deployment on testnet and mainnet. [blend/pool-v2.1.json](/records/blend/pool-v2.1.json) records each address, its hash and all 36 transactions.

| Contract | Address | Wasm | Same code as Blend's |
|---|---|---|---|
| Pool factory | `CAJYMR6LU5NLU4HK73MCMMTLAMGBOLX2UBYXOTF5WH4ULPTVJ37ATUPT` | `31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9` | `CBZXXYZK…` on testnet, `CACUXRNB…` on mainnet |
| Backstop | `CCH3AIAQM7NQGUC6NBGRQEXRQVXQM4XIPG54YJZL6WN6VNKQG5OUZ5EB` | `c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2` | `CBGSFY6N…` on testnet, `CCS4AZ5O…` on mainnet |
| Lending pool | `CDTNXULE7FLUTTCHDUN6ZPY5T2F4DUSLHDTCKUP45QYZGRGWWB6H4ALV` | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` | `CB3447A4…` on testnet, `CBAKAZUE…` on mainnet |
| Emitter, Blend's v1 emitter, which v2 uses | `CCEDV4PJ7KBULU2OGMORIQVTA3UJPHFUSKY2VX2KYTYUT7SMZI5XZZF5` | `438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89` | `CC3WJVJI…` on testnet, `CCOQM6S7…` on mainnet |
| Backstop's Comet pool, Comet v1.1 | `CCPTXWCTOA2SAHO2T5ENTSPKTZLYRD3UCVRY2QVGFDSWXOAUB324FUQN` | `d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687` | `CBHZQXQF…` on testnet, `CASYAKK3…` on mainnet |

It had the same reserves and the same oracle-aggregator, and blend-utils' `deployBlend` brought up its factory, backstop and emitter before the same steps as above. It reached active the same way.

The backstop holds two of Veltrin's own test tokens, named so they can't pass for Blend's BLND or Circle's USDC. VLTSTAKE stands where BLND does and VLTPAIR where USDC does, at 80% and 20% of the Comet pool. Their issuer issued only what the threshold needs plus 5%, then locked itself, so no more can be issued. Blend's threshold is `floor(stake)^4 x floor(pair) >= 10^25` in whole tokens. With the Comet pool started at 4 VLTSTAKE to 1 VLTPAIR, `256 x pair^5 >= 10^25 x 1.05`, which gives 33,312 VLTPAIR and 133,248 VLTSTAKE. That product is the Comet pool's invariant to the fifth power, so no swap can bring the backstop under the threshold.

## Check the code yourself

Compare the code a vault runs with the hash on this page. stellar.expert shows it on the contract's page, or fetch it with the Stellar CLI, as each deploy record suggests:

```sh
stellar contract fetch --id CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X --network testnet | shasum -a 256
```

It should print `c8738cdd856c2b05e114edad99ed656c81bf1d7ff415dfdb5ee6866f7b585724`. Then open the deploy transaction from [deploy/vault-c8738cdd856c-CAIETK7V.json](/records/deploy/vault-c8738cdd856c-CAIETK7V.json), [`7cfb298e`](https://stellar.expert/explorer/testnet/tx/7cfb298e69f5c486c7041c93785204102654e22041aca2feb0ae4da4e9f7edfa), and check the config it passed matches the table above. The vault's own `config()` returns the same values, and its address follows from the owner's account and the salt above. All of this was checked against testnet on 30 Dec 2026. [Evidence](/docs/evidence) covers the rest of the recorded runs.
