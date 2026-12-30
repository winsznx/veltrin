# Third-party notices

Veltrin includes or adapts the third-party software listed below. Each section names what is used, where it comes from, and the licence it ships under.

The first two sections cover code in this repository written from someone else's. The rest cover packages the web app and the API ship. Contracts Veltrin only calls, and testnet code its tests fetch by hash, aren't in this repository, and [Official sources](README.md#official-sources) lists them.

## OpenZeppelin Stellar Contracts

`contracts/stellar/vault-policy/src/account.rs` copies three types, `Signer`, `ContextRuleType` and `ContextRule`, with their names and field order, from `packages/accounts/src/smart_account/storage.rs` in OpenZeppelin's stellar-contracts v0.8.0, commit `ddc327eb92d63709436da3a8455f641c2d5476c5` (https://github.com/OpenZeppelin/stellar-contracts). The vault policy implements that library's `Policy` interface. It is MIT licensed.

```text
MIT License

Copyright (c) 2024 OpenZeppelin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Blend

`contracts/stellar/vault/src/blend.rs` declares the part of the Blend pool's interface the vault calls, with the pool's own type and field names, and `packages/domain/src/blend.ts` works out health, interest and limits the way the pool contract does, rounding the same way at each step. Both follow Blend's blend-contracts-v2 (https://github.com/blend-capital/blend-contracts-v2). `scripts/blend-*.ts` run Blend's own blend-utils from a separate checkout. Blend has published blend-contracts-v2 under the MIT licence since 26 Oct 2026, before any of this was written.

```text
MIT License

Copyright (c) 2026 Blend

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```


## pdf-lib

apps/api uses pdf-lib 1.17.1 (https://github.com/Hopding/pdf-lib) to render invoice PDFs. It is MIT licensed.

```text
MIT License

Copyright (c) 2019 Andrew Dillon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Embla Carousel

The landing's Built on row uses embla-carousel-react and embla-carousel-auto-scroll 8.6.0 (https://www.embla-carousel.com) to loop the row, with embla-carousel and embla-carousel-reactive-utils 8.6.0, which they bring in. All four are MIT licensed. The npm packages carry no licence file, so the text below is the one in the project's repository (https://github.com/davidjerleke/embla-carousel).

```text
MIT License

Copyright (c) David Jerleke.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Lucide

The web app uses lucide-react 1.96.0 (https://lucide.dev) for its icons. It is ISC licensed, and some icons derive from Feather under the MIT licence, as the licence file below explains.

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Every package in the web build

The web app's JavaScript holds code from the packages below, found by reading the modules in the build on 30 Dec 2026. Each keeps its own copyright, and the texts of the licences follow. The Apache License 2.0 is the text in this repository's [LICENSE](LICENSE).

| Package | Version | Licence | Copyright |
|---|---|---|---|
| [@albedo-link/intent](https://www.npmjs.com/package/@albedo-link/intent/v/0.12.0) | 0.12.0 | MIT | Copyright (c) 2019 StellarExpert Team |
| [@creit.tech/stellar-wallets-kit](https://www.npmjs.com/package/@creit.tech/stellar-wallets-kit/v/2.8.0) | 2.8.0 | MIT | No notice in the package |
| [@creit.tech/xbull-wallet-connect](https://www.npmjs.com/package/@creit.tech/xbull-wallet-connect/v/0.4.0) | 0.4.0 | not stated in the package | No notice in the package |
| [@exodus/bytes](https://www.npmjs.com/package/@exodus/bytes/v/1.16.0) | 1.16.0 | MIT | Copyright (c) 2024-2025 Exodus Movement |
| [@lobstrco/signer-extension-api](https://www.npmjs.com/package/@lobstrco/signer-extension-api/v/2.0.0) | 2.0.0 | GPL-3.0 | No notice in the package |
| [@metamask/connect-stellar](https://www.npmjs.com/package/@metamask/connect-stellar/v/0.3.0) | 0.3.0 | ISC | Copyright (c) 2021 MetaMask |
| [@metamask/multichain-api-client](https://www.npmjs.com/package/@metamask/multichain-api-client/v/0.12.0) | 0.12.0 | ISC | Copyright (c) 2021 MetaMask |
| [@noble/ed25519](https://www.npmjs.com/package/@noble/ed25519/v/3.3.0) | 3.3.0 | MIT | Copyright (c) 2019 Paul Miller (https://paulmillr.com) |
| [@noble/hashes](https://www.npmjs.com/package/@noble/hashes/v/1.8.0) | 1.8.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) |
| [@noble/hashes](https://www.npmjs.com/package/@noble/hashes/v/2.5.1) | 2.5.1 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) |
| [@preact/signals-core](https://www.npmjs.com/package/@preact/signals-core/v/1.15.0) | 1.15.0 | MIT | Copyright (c) 2022-present Preact Team |
| [@preact/signals](https://www.npmjs.com/package/@preact/signals/v/2.9.0) | 2.9.0 | MIT | Copyright (c) 2022-present Preact Team |
| [@simplewebauthn/browser](https://www.npmjs.com/package/@simplewebauthn/browser/v/13.3.0) | 13.3.0 | MIT | Copyright (c) 2020 Matthew Miller |
| [@stellar/freighter-api](https://www.npmjs.com/package/@stellar/freighter-api/v/6.0.0) | 6.0.0 | Apache-2.0 | No notice in the package |
| [@stellar/js-xdr](https://www.npmjs.com/package/@stellar/js-xdr/v/5.0.0) | 5.0.0 | Apache-2.0 | Copyright 2015 Stellar Development Foundation |
| [@stellar/stellar-sdk](https://www.npmjs.com/package/@stellar/stellar-sdk/v/17.5.0) | 17.5.0 | Apache-2.0 | Copyright 2015 Stellar Development Foundation; Copyright (c) 2011 Google Inc |
| [@tanstack/query-core](https://www.npmjs.com/package/@tanstack/query-core/v/5.109.0) | 5.109.0 | MIT | Copyright (c) 2021-present Tanner Linsley |
| [@tanstack/react-query](https://www.npmjs.com/package/@tanstack/react-query/v/5.109.0) | 5.109.0 | MIT | Copyright (c) 2021-present Tanner Linsley |
| [@twind/core](https://www.npmjs.com/package/@twind/core/v/1.1.3) | 1.1.3 | MIT | Copyright (c) 2022 the contributors at https://github.com/tw-in-js/twind/graphs/contributors |
| [@twind/preset-autoprefix](https://www.npmjs.com/package/@twind/preset-autoprefix/v/1.0.7) | 1.0.7 | MIT | Copyright (c) 2022 the contributors at https://github.com/tw-in-js/twind/graphs/contributors |
| [@twind/preset-tailwind](https://www.npmjs.com/package/@twind/preset-tailwind/v/1.1.4) | 1.1.4 | MIT | Copyright (c) 2022 the contributors at https://github.com/tw-in-js/twind/graphs/contributors |
| [bignumber.js](https://www.npmjs.com/package/bignumber.js/v/11.1.5) | 11.1.5 | MIT | Copyright (c) 2026 Michael Mclaughlin |
| [dijkstrajs](https://www.npmjs.com/package/dijkstrajs/v/1.0.3) | 1.0.3 | MIT | Copyright (C) 2008 Wyatt Baldwin |
| [embla-carousel-auto-scroll](https://www.npmjs.com/package/embla-carousel-auto-scroll/v/8.6.0) | 8.6.0 | MIT | No notice in the package |
| [embla-carousel-react](https://www.npmjs.com/package/embla-carousel-react/v/8.6.0) | 8.6.0 | MIT | No notice in the package |
| [embla-carousel-reactive-utils](https://www.npmjs.com/package/embla-carousel-reactive-utils/v/8.6.0) | 8.6.0 | MIT | No notice in the package |
| [embla-carousel](https://www.npmjs.com/package/embla-carousel/v/8.6.0) | 8.6.0 | MIT | No notice in the package |
| [eventsource-parser](https://www.npmjs.com/package/eventsource-parser/v/3.1.1) | 3.1.1 | MIT | Copyright (c) 2026 Espen Hovlandsdal |
| [eventsource](https://www.npmjs.com/package/eventsource/v/4.1.1) | 4.1.1 | MIT | Copyright (c) EventSource GitHub organisation |
| [feaxios](https://www.npmjs.com/package/feaxios/v/0.0.23) | 0.0.23 | MIT | Copyright (c) 2024 divyam234; Copyright 2019 Softonic International S.A. |
| [htm](https://www.npmjs.com/package/htm/v/3.1.1) | 3.1.1 | Apache-2.0 | Copyright 2018 Google Inc. |
| [lucide-react](https://www.npmjs.com/package/lucide-react/v/1.96.0) | 1.96.0 | ISC | Copyright (c) 2026 Lucide Icons and Contributors; Copyright (c) 2013-present Cole Bemis |
| [preact](https://www.npmjs.com/package/preact/v/10.29.8) | 10.29.8 | MIT | Copyright (c) 2015-present Jason Miller |
| [qrcode](https://www.npmjs.com/package/qrcode/v/1.5.4) | 1.5.4 | MIT | Copyright (c) 2012 Ryan Day |
| [react-dom](https://www.npmjs.com/package/react-dom/v/19.3.1) | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| [react-router](https://www.npmjs.com/package/react-router/v/8.5.5) | 8.5.5 | MIT | Copyright (c) React Training LLC 2015-2019; Copyright (c) Remix Software Inc. 2020-2021; Copyright (c) Shopify Inc. 2022-2023 |
| [react](https://www.npmjs.com/package/react/v/19.3.1) | 19.3.1 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| [rxjs](https://www.npmjs.com/package/rxjs/v/7.8.2) | 7.8.2 | Apache-2.0 | Copyright (c) 2015-2018 Google, Inc., Netflix, Inc., Microsoft Corp. and contributors |
| [scheduler](https://www.npmjs.com/package/scheduler/v/0.28.0) | 0.28.0 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| [smart-account-kit-bindings](https://www.npmjs.com/package/smart-account-kit-bindings/v/0.6.0) | 0.6.0 | MIT | No notice in the package |
| [smart-account-kit](https://www.npmjs.com/package/smart-account-kit/v/0.11.1) | 0.11.1 | Apache-2.0 | Copyright 2025 Tyler van der Hoeven |
| [style-vendorizer](https://www.npmjs.com/package/style-vendorizer/v/2.2.3) | 2.2.3 | MIT | Copyright (c) 2020-2022 Kristóf Poduszló |
| [tslib](https://www.npmjs.com/package/tslib/v/2.9.1) | 2.9.1 | 0BSD | Copyright (c) Microsoft Corporation. |
| [tweetnacl-util](https://www.npmjs.com/package/tweetnacl-util/v/0.15.1) | 0.15.1 | Unlicense | No notice in the package |
| [tweetnacl](https://www.npmjs.com/package/tweetnacl/v/1.0.3) | 1.0.3 | Unlicense | No notice in the package |
| [uint8array-extras](https://www.npmjs.com/package/uint8array-extras/v/1.6.0) | 1.6.0 | MIT | Copyright (c) Sindre Sorhus (https://sindresorhus.com) |
| [viem](https://www.npmjs.com/package/viem/v/2.58.16) | 2.58.16 | MIT | Copyright (c) 2023-present weth, LLC |

`@lobstrco/signer-extension-api` comes in with Stellar Wallets Kit's LOBSTR module, in a file that loads only when the wallet list opens.

The MIT licence, for each package marked MIT above, under its own copyright line:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The ISC licence, for each package marked ISC above, under its own copyright line:

```text
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

tslib's 0BSD licence asks for no notice, and tweetnacl and tweetnacl-util are in the public domain under the Unlicense.

## The API and the worker

The Docker image installs their npm packages whole, with the licence files they ship, at the versions `pnpm-lock.yaml` pins. `@pdf-lib/fontkit` and `woff2sfnt-sfnt2woff` declare the MIT licence and ship no licence file. `pnpm licenses list --prod --filter @veltrin/api --filter @veltrin/worker` lists them all.

Invoice PDFs embed the letters they use from Noto Sans, Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic), under the SIL Open Font License 1.1. The font files come from `@expo-google-fonts/noto-sans`, whose `LICENSE_FONT` has the licence, and aren't in this repository.
