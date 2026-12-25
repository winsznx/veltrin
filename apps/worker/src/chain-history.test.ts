import assert from "node:assert/strict";
import { test } from "node:test";
import { failedCallOf, plain, type HorizonTransaction } from "./chain-history.ts";

/** The stranger account's withdraw_cash on the demo vault, refused on testnet on 25 Dec 2026, as Horizon returns it. */
const REFUSED: HorizonTransaction = {
  "hash": "c27c7cee2e44b047ac09b65913d047ca7c04ea84b3e707310e1ba586049cecd2",
  "successful": false,
  "ledger": 6426965,
  "created_at": "2026-12-25T00:28:04Z",
  "source_account": "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF",
  "envelope_xdr": "AAAAAgAAAABqBroxPy9+xkwHGWtTTLnMksxSDnMIwkMvD1DPg/EUxgAD0goAYN+8AAAACgAAAAEAAAAAAAAAAAAAAABrLbjPAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABwXDFgHBJEiZJo4EpXOoJ4ADruuezxfED8jJ21hzqLEsAAAANd2l0aGRyYXdfY2FzaAAAAAAAAAEAAAAKAAAAAAAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAAHBcMWAcEkSJkmjgSlc6gngAOu657PF8QPyMnbWHOosSwAAAA13aXRoZHJhd19jYXNoAAAAAAAAAQAAAAoAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAEAAAAAAAAABAAAAAAAAAAApIePECEz0p/O4vMNoAs6LWDhZtJAwDG5S0VicVS2O9YAAAAGAAAAAVBFzV7Acpp2j9WtAlBYUt9PAo3Ogw5axSIJukhIOy8BAAAAFAAAAAEAAAAGAAAAAcFwxYBwSRImSaOBKVzqCeAA67rns8XxA/IydtYc6ixLAAAAFAAAAAEAAAAHyHOM3YVsKwXhFO2tme1lbIG/HX/0Fd/bXuaGb3tYVyQAAAADAAAAAQAAAACkh48QITPSn87i8w2gCzotYOFm0kDAMblLRWJxVLY71gAAAAFVU0RDAAAAAEI+fQXy7K+/7BkrIVo/G+lq7bjY5wJUq+NBPgIH3layAAAABgAAAAAAAAAApIePECEz0p/O4vMNoAs6LWDhZtJAwDG5S0VicVS2O9YAAAAVU6/7c7wbyYsAAAAAAAAABgAAAAFQRc1ewHKado/VrQJQWFLfTwKNzoMOWsUiCbpISDsvAQAAABAAAAABAAAAAgAAAA8AAAAHQmFsYW5jZQAAAAASAAAAAcFwxYBwSRImSaOBKVzqCeAA67rns8XxA/IydtYc6ixLAAAAAQAcE7kAAAEEAAABoAAAAAAAAejTAAAAAYPxFMYAAABA6g2JnzxeJS9JqB56u62vIOyVTMvj7vjG1do4EKWi8pMWo7lnDduVUexlg+qWq6rf+3hpVXgYWQBAJkMFRHvICA==",
  "result_xdr": "AAAAAAAAIW3/////AAAAAQAAAAAAAAAY/////gAAAAA=",
  "paging_token": "27603604487614464"
};

test("a refused vault call reads back as who called what, and the ledger's result", () => {
  // #given a failed transaction from Horizon
  // #when its call is read
  const call = failedCallOf(REFUSED);

  // #then it names the signer, the vault, the function and why the ledger refused it
  assert.deepEqual(call, {
    txHash: REFUSED.hash,
    signer: "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF",
    contract: "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6",
    call: "withdraw_cash",
    result: "invokeHostFunctionTrapped",
    ledger: 6426965,
    at: new Date("2026-12-25T00:28:04Z"),
  });
});

test("a transaction that succeeded isn't a refusal", () => {
  // #given the same transaction marked as successful
  // #when its call is read
  // #then there is none
  assert.equal(failedCallOf({ ...REFUSED, successful: true }), undefined);
});

test("decoded values keep integers and bytes exact as JSON", () => {
  // #given a decoded PaidOut event's parts
  const decoded = { amount: 10_000_000n, recipient: new Uint8Array([0, 1, 255]), rule: { repay_bps: 5000 }, nothing: undefined };

  // #when they are made storable
  // #then integers are decimal strings, bytes are hex and nested structs keep their fields
  assert.deepEqual(plain(decoded), { amount: "10000000", recipient: "0001ff", rule: { repay_bps: 5000 }, nothing: null });
});
