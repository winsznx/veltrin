import assert from "node:assert/strict";
import { test } from "node:test";
import { collectionOf, contractAddress, invoiceKey, VAULT_POLICY_SALT, vaultOf, vaultsOf } from "./addresses.ts";
import { VAULT_POLICY } from "./network.ts";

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

test("an owner's vault addresses at every salt match the vaults deployed under them", () => {
  // #given the owner of the vaults recorded in evidence/deploy, salt 6 then 5, 4, 3, 2 and 1
  const owner = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";

  // #then salt 6 gives the vault on the official v2.1 pool, 5 the one on the self-deployed v2.1 pool, 4 the one on the v2 pool, 3 the first working sale's, 2 the broken sale's, and 1 the address it held first
  assert.deepEqual(vaultsOf(owner), [
    "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X",
    "CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX",
    "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6",
    "CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT",
    "CB37XSPUBCSSC7YP7QE3FANYIYOHUC3PMWIQ66BY6VX2DAKAXWOVL23A",
    "CC64HL5QUJ2Z5UGHN6FZWAS6OTGPYB5HI2LFCY6FM3YJSTS7ZU5MREDS",
  ]);
});

test("the vault policy's address is the one the owner account deploys under its salt", () => {
  // #given the owner account that deployed the policy
  const owner = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";

  // #when the address is derived from its salt
  const derived = contractAddress(owner, VAULT_POLICY_SALT);

  // #then it is the address the app names
  assert.equal(derived, VAULT_POLICY);
});
