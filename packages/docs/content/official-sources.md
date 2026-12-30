Veltrin trusts a handful of contracts and services it doesn't own: Circle's USDC and CCTP, Blend's v2.1 pool factory and testnet backstop, two price feeds, Soroswap, the smart account code and signature verifiers behind passkeys, and what lets a payment pay its gas in USDC. Each address here was taken from its provider's own page, or worked out from something on that page, and this list is the one the code reads. Blend's v2 factory and the v2 pool are here too, marked retired, because older vaults still hold a position there. Nothing new is lent against them.

`pnpm check:sources` reads every address and fails if any of them isn't what its source says, or if the code behind Circle's Stellar contracts or the signature verifiers has changed. It needs no keys, since it only reads.

## How each address was tied to its source

| Method | What it means |
|---|---|
| Docs table | The address is printed on the provider's own page or in their published contracts file |
| Published config | The address is a value in the configuration the provider's own app ships with |
| Contract storage | The address is stored in a contract from this list, and is read from the ledger |
| CLI derivation | The Stellar CLI computes the address from the asset, as Stellar's docs describe |
| Deploy transaction | The transaction that created the contract shows who created it and through what |
| Library source | The address is in the source of a library Veltrin ships, at the version it ships |

## Stellar testnet

| What | Address | Source | Method |
|---|---|---|---|
| USDC issuer | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` | [Circle, USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) | Docs table |
| USDC asset contract | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | [Stellar CLI, `stellar contract id asset`](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset) | CLI derivation |
| XLM asset contract | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) | [Stellar CLI, `stellar contract id asset`](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset) | CLI derivation |
| CCTP TokenMessengerMinter | [`CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP`](https://stellar.expert/explorer/testnet/contract/CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP) | [Circle, CCTP Stellar contracts](https://developers.circle.com/cctp/references/stellar-contracts) | Docs table |
| CCTP MessageTransmitter | [`CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY`](https://stellar.expert/explorer/testnet/contract/CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY) | [Circle, CCTP Stellar contracts](https://developers.circle.com/cctp/references/stellar-contracts) | Docs table |
| CCTP CctpForwarder | [`CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ`](https://stellar.expert/explorer/testnet/contract/CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ) | [Circle, CCTP Stellar contracts](https://developers.circle.com/cctp/references/stellar-contracts) | Docs table |
| Blend v2.1 backstop | [`CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI`](https://stellar.expert/explorer/testnet/contract/CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI) | [Blend, `.env.testnet` in blend-ui](https://github.com/blend-capital/blend-ui/blob/a10974f661ad646c701c10203739aca7ee03aa3a/.env.testnet) | Published config |
| Blend v2.1 pool factory | [`CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS`](https://stellar.expert/explorer/testnet/contract/CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS) | [The v2.1 backstop's own storage, `PoolFact`](https://stellar.expert/explorer/testnet/contract/CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI) | Contract storage |
| Blend v2 pool factory, retired | [`CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6`](https://stellar.expert/explorer/testnet/contract/CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6) | [Blend, `testnet.contracts.json` in blend-utils](https://github.com/blend-capital/blend-utils/blob/3e719416a3c8c3ada8cc1e82ac088953c087205d/testnet.contracts.json) | Docs table |
| Blend v2 pool lending Circle USDC, retired | [`CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW`](https://stellar.expert/explorer/testnet/contract/CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW) | [Its deploy transaction, `e0c6be31`](https://stellar.expert/explorer/testnet/tx/e0c6be314bcb13286c629223e90d8d5f29773ff397ae6db78750112f646535ae) | Deploy transaction |
| Reflector external prices | [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | [Reflector, testnet config](https://orchestrator-testnet.reflector.network/config) | Docs table |
| RedStone price adapter | [`CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) | [RedStone, `redstone_adapter-id.testnet`](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/88bfc0b3a13239c38ec97405a70270dae3ac9961/packages/stellar-connector/stellar/redstone_adapter-id.testnet) | Docs table |
| Soroswap router | [`CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD`](https://stellar.expert/explorer/testnet/contract/CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD) | [Soroswap, `testnet.contracts.json` in soroswap/core](https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json) | Docs table |
| Soroswap factory | [`CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY`](https://stellar.expert/explorer/testnet/contract/CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY) | [Soroswap, `testnet.contracts.json` in soroswap/core](https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json) | Docs table |
| WebAuthn verifier, passkeys | [`CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F`](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F) | [smart-account-kit, deployment manifest](https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md) | Docs table |
| Ed25519 verifier, recovery and scheduler keys | [`CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4`](https://stellar.expert/explorer/testnet/contract/CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4) | [smart-account-kit, deployment manifest](https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md) | Docs table |
| Smart account code, by wasm hash | `c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1` | [smart-account-kit, deployment manifest](https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md) | Docs table |

The Blend, Soroswap and smart-account-kit links point at a fixed commit of each project's file, so the address you read there is the one Veltrin took, even if the file changes later.

### The signature verifiers

The two verifiers decide whether a signature is good on every passkey account: the WebAuthn one for each passkey, and the Ed25519 one for the recovery key and Veltrin's scheduler key. A wrong or changed verifier could approve a signature nobody made. They come from the deployment manifest of Stellar's smart-account-kit, which names both addresses, the code each runs and the OpenZeppelin release it was built from. The account code itself is OpenZeppelin's stellar-accounts v0.8.0, listed there by its hash, since every account is its own contract.

### The Blend pools

New vaults use a pool deployed by Blend's official v2.1 factory and backed by Blend's official testnet backstop. The backstop is the one Blend's own app ships with for testnet, and the factory is the one that backstop stores, so both come from Blend. blend-utils' own list of testnet contracts still names v2's addresses, so it won't match these. The Blend team sent the BLND:USDC LP tokens that back the pool. Veltrin administers the pool itself, so this list doesn't hold it, and [Contracts](/docs/contracts#blend-v2-1-on-testnet) lists it with the transactions that set it up. Its oracle reads Reflector, so the API compares its prices with RedStone before it lends.

The vaults before it used Veltrin's own deployment of Blend v2.1's contracts, CDTNXULE, from before the official backstop could be funded. Each of its contracts runs the same wasm as Blend's own v2.1 deployment. It's retired: its vaults repay and withdraw there and borrow nothing new.

The retired v2 pool isn't the one Blend lists as its own testnet pool. Blend's official v2 factory, the one in Blend's contracts file, deployed it in transaction `e0c6be31` on 10 Mar 2026, for a third party who administers it and runs its oracle. Veltrin used it because it lends Circle's testnet USDC. Its operator can change its prices or freeze it, so while it lent to Veltrin's vaults the API compared its prices with Reflector and RedStone. See [Prices and health](/docs/prices-and-health).

### Why v2 was retired

On 25 Aug 2026 a bug in Comet v1.0 was used on mainnet to take about 717,000 USDC from the BLND:USDC pool behind Blend v2's backstop ([DefiLlama's list of exploits](https://defillama.com/hacks)). A pool could swap a token for itself, which left its recorded reserve below what it held ([Comet's fix](https://github.com/CometDEX/comet-contracts-v1/pull/12)). Blend's own contracts weren't at fault, but the damaged backstop put every v2 pool on ice, so none could take new borrowing ([Blend's v2.1 proposal](https://github.com/blend-capital/blend-contracts-v2/discussions/64)).

Blend v2.1 runs the same v2 pool, factory and backstop code with a new backstop token on [Comet v1.1.0](https://github.com/CometDEX/comet-contracts-v1/releases/tag/v1.1.0), released on 11 Sep 2026, which refuses such swaps. Blend's app added it in [October](https://github.com/blend-capital/blend-ui/pull/238).

Veltrin used the v2 pool above on testnet until 28 Dec 2026, four months after the exploit, and moved new vaults to v2.1 that day. The records of earlier runs are labelled v2.

## Circle's attestation service

| What | Address | Source | Method |
|---|---|---|---|
| Circle attestation API, sandbox | `https://iris-api-sandbox.circle.com` | [Circle, CCTP technical guide](https://developers.circle.com/cctp/references/technical-guide) | Docs table |

The worker asks it for each burn's attestation, and the API asks it for the current CCTP fees when it prices a payout. See [Fees](/docs/fees).

## EVM testnets

Circle uses the same `TokenMessengerV2` and `MessageTransmitterV2` address on every EVM testnet.

| What | Chain | Address | Source |
|---|---|---|---|
| USDC | Base Sepolia | [`0x036CbD53842c5426634e7929541eC2318f3dCF7e`](https://sepolia.basescan.org/address/0x036CbD53842c5426634e7929541eC2318f3dCF7e) | [Circle, USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| USDC | Arbitrum Sepolia | [`0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d`](https://sepolia.arbiscan.io/address/0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d) | [Circle, USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| USDC | Ethereum Sepolia | [`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`](https://sepolia.etherscan.io/address/0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238) | [Circle, USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| USDC | Polygon PoS Amoy | [`0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582`](https://amoy.polygonscan.com/address/0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582) | [Circle, USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| CCTP TokenMessengerV2 | All four | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | [Circle, CCTP contract addresses](https://developers.circle.com/cctp/references/contract-addresses) |
| CCTP MessageTransmitterV2 | All four | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | [Circle, CCTP contract addresses](https://developers.circle.com/cctp/references/contract-addresses) |

Every EVM address here came from a docs table. The messenger and transmitter on each chain: [Base Sepolia](https://sepolia.basescan.org/address/0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA), [Arbitrum Sepolia](https://sepolia.arbiscan.io/address/0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA), [Ethereum Sepolia](https://sepolia.etherscan.io/address/0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA) and [Polygon PoS Amoy](https://amoy.polygonscan.com/address/0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA) for the messenger, and [Base Sepolia](https://sepolia.basescan.org/address/0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275), [Arbitrum Sepolia](https://sepolia.arbiscan.io/address/0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275), [Ethereum Sepolia](https://sepolia.etherscan.io/address/0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275) and [Polygon PoS Amoy](https://amoy.polygonscan.com/address/0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275) for the transmitter.

### Gas paid in USDC

Two of Veltrin's own keys, the demo payer's and the worker's, pay gas on the EVM testnets in USDC. Those operations go through the contracts and the service below, at the same addresses on all four chains. The worker also reads Arbitrum's block number through Multicall3.

| What | Address | Source | Method |
|---|---|---|---|
| Circle Paymaster v0.8 | `0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966` | [Circle, Paymaster addresses](https://developers.circle.com/paymaster/addresses-and-events) | Docs table |
| ERC-4337 EntryPoint v0.8 | `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108` | [account-abstraction v0.8.0 release](https://github.com/eth-infinitism/account-abstraction/releases/tag/v0.8.0) | Docs table |
| Simple7702Account code | `0xe6Cae83BdE06E4c305530e199D7217f42808555B` | [viem 2.58.16, `toSimple7702SmartAccount`](https://github.com/wevm/viem/blob/viem%402.58.16/src/account-abstraction/accounts/implementations/toSimple7702SmartAccount.ts) | Library source |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | [Multicall3's README](https://github.com/mds1/multicall3/blob/b667d67ecfa5361a81e8f110234ce242613b0012/README.md) | Docs table |
| Pimlico public bundler | `https://public.pimlico.io` | [Pimlico, public endpoint](https://docs.pimlico.io/references/bundler/public-endpoint) | Docs table |

## Hosts the web app loads from

| What | Host | Source | Method |
|---|---|---|---|
| Wallet icons, most wallets | `https://stellar.creit.tech` | [Stellar Wallets Kit 2.8.0](https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules) | Library source |
| Wallet icon, Scopuly | `https://scopuly.com` | [Stellar Wallets Kit 2.8.0](https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules) | Library source |
| Wallet icon, OneKey | `https://uni.onekey-asset.com` | [Stellar Wallets Kit 2.8.0](https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules) | Library source |

The icons load when the app lists wallets or shows the one you connected. The typeface comes from Fontshare, at `api.fontshare.com` and `cdn.fontshare.com`, on every page.

## The nodes it reads through

Veltrin reads each chain through a public RPC node, and trusts what that node answers. They aren't checked, since the checks themselves go through them: `soroban-testnet.stellar.org` and `horizon-testnet.stellar.org` for Stellar, `sepolia.base.org` for Base, `sepolia-rollup.arbitrum.io` for Arbitrum, and `ethereum-sepolia-rpc.publicnode.com` and `polygon-amoy-bor-rpc.publicnode.com` for Ethereum and Polygon.

## What the check reads

`pnpm check:sources` reads each address the way its provider describes it, so a wrong address fails rather than passing quietly.

| Address | What the check confirms |
|---|---|
| USDC issuer | The account exists on testnet, and the USDC asset it issues has the contract ID above |
| USDC and XLM asset contracts | The ID derived from the asset matches, and the contract's `name()` is `USDC:GBBD47IF...` or `native` |
| CCTP contracts on Stellar | Each runs the wasm it ran on 30 Dec 2026. Circle publishes no hashes, so a change means Circle has upgraded it and the new code needs reading |
| WebAuthn and Ed25519 verifiers | Each runs the wasm smart-account-kit's manifest lists |
| Smart account code | The code uploaded under that hash hashes to it |
| Circle attestation API | Its fee endpoint for Stellar to Base Sepolia answers `200` |
| Blend v2.1 backstop | It runs Blend's v2.1 backstop code, its `backstop_token()` is Blend's BLND:USDC comet, and the check reports the LP it holds for the pool new vaults use |
| Blend v2.1 pool factory | The backstop stores it as `PoolFact`, it runs Blend's v2.1 factory code, and `is_pool` is `true` for the pool new vaults use and `false` for an address that isn't one |
| Blend v2 pool factory, retired | `is_pool` is `true` for the pool and `false` for an address that isn't one |
| Blend v2 pool, retired | Its deploy transaction succeeded and called the factory's `deploy`, and the check reports the oracle that prices it |
| Reflector | `decimals()` is 14, and it has a price for XLM |
| RedStone | `read_price_data` returns a price for XLM |
| Soroswap router and factory | The router's `get_factory()` is the factory, and the factory's pair for XLM and USDC is `CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS` |
| USDC on each EVM chain | `symbol()` is `USDC` and `decimals()` is 6 |
| CCTP on each EVM chain | The messenger's `localMessageTransmitter()` is the transmitter, and the transmitter's `localDomain()` is the chain's CCTP domain |
| Circle Paymaster | On each chain, `entryPoint()` is EntryPoint v0.8 and `token()` is Circle's USDC |
| EntryPoint, Simple7702Account and Multicall3 | On each chain, each has code and is the one viem uses |
| Pimlico public bundler | On each chain, it lists EntryPoint v0.8 as supported |
| Wallet icon hosts | They're the only outside hosts the installed wallet kit loads icons from, and one icon on each answers `200` |

The check also fails if this page or the list in the project's README leaves out anything the code reads. [Contracts](/docs/contracts#third-party-contracts) shows how the vault uses each of these, and [Chains and testnet](/docs/chains-and-testnet) which chains are offered.
