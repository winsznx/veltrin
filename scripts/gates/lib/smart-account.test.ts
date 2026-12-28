import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { ruleIdsFor } from "./smart-account.ts";

const VAULT = "CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX";

const invocation = (contract: string, method: string, inner: xdr.SorobanAuthorizedInvocation[] = []): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args: [] }),
    ),
    subInvocations: inner,
  });

test("a call with nothing inside it carries one context", () => {
  // #given a vault call the account authorizes alone
  const call = invocation(VAULT, "withdraw_cash");

  // #then it gets the one rule id
  assert.deepEqual(ruleIdsFor(call, 1), [1]);
});

test("a deposit carries its own context and the transfer out of the account inside it", () => {
  // #given a deposit whose XLM transfer the account also authorizes, and a transfer nested below that
  const deposit = invocation(VAULT, "deposit", [invocation(STELLAR.xlm, "transfer", [invocation(STELLAR.usdc, "transfer")])]);

  // #then every invocation in the tree gets the rule id, in the tree's order
  assert.deepEqual(ruleIdsFor(deposit, 0), [0, 0, 0]);
});
