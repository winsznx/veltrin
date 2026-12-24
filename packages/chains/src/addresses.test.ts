import assert from "node:assert/strict";
import { test } from "node:test";
import { collectionOf, invoiceKey, vaultOf } from "./addresses.ts";

const DEMO_VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";

test("a collection's address matches what the deployed vault reported for the same invoice", () => {
  // The testnet vault's `collection` returned this for invoiceKey("check") on 24 Dec 2026.
  assert.equal(collectionOf(DEMO_VAULT, invoiceKey("check")), "CBKZFI3WXYHWULGKZM5NYYVUWVOVVQQH2CU6HE34WMW6MGCZEJ7ENNSV");
});

test("each owner has one vault address and two owners never share one", () => {
  const owner = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";
  const other = "GCVERV67OLPOASM2KF4URGUVXBA3P4LKE57FZIAI77VJCJIRUJHKMEGP";
  assert.equal(vaultOf(owner), vaultOf(owner));
  assert.notEqual(vaultOf(owner), vaultOf(other));
  assert.match(vaultOf(owner), /^C[A-Z2-7]{55}$/);
});
