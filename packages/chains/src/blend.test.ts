import assert from "node:assert/strict";
import { test } from "node:test";
import { liquidationKey } from "./blend.ts";

/** An auction that was open on another Blend testnet pool, read from the ledger on 30 Dec 2026. */
const OPEN = {
  pool: "CA72PKNLLFJIBSB5BEF6GKILSZE2DVQQ4C2OHL7LQAQTRKDCKGR2GGBQ",
  user: "GBSAB5OLANAZZR2GVBVWL6ZBKCTGVM6IVDJLQNQ2GPNTL3HDJFI3SC4R",
  key: "AAAABgAAAAE/p6mrWVKAyD0JC+MpC5ZJodYQ4LTjr+uAITioYlGjowAAABAAAAABAAAAAgAAAA8AAAAHQXVjdGlvbgAAAAARAAAAAQAAAAIAAAAPAAAACWF1Y3RfdHlwZQAAAAAAAAMAAAAAAAAADwAAAAR1c2VyAAAAEgAAAAAAAAAAZAD1ywNBnMdGqGtl+yFQpmqzyKjSuDYaM9s17ONJUbkAAAAA",
};

test("a liquidation is looked up under the key a Blend pool really stored one at", () => {
  // #given an auction the ledger held
  // #when its key is built
  // #then it's the key that found it
  assert.equal(liquidationKey(OPEN.pool, OPEN.user).toXdr("base64"), OPEN.key);
});
