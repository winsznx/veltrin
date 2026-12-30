import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { Ask } from "../../../../packages/chains/src/asked.ts";
import type { Prepared } from "./api.ts";
import { signAndRelay } from "./signed-action.ts";

afterEach(() => mock.restoreAll());

const ASKS: Ask[] = [{ kind: "remove_rule", ruleId: 2 }];
const never = (): never => assert.fail("this owner signs the other way");

test("a wallet's signed transaction is what goes to the API", async () => {
  // #given a wallet owner and an API that takes the transaction
  const bodies: unknown[] = [];
  mock.method(globalThis, "fetch", (_: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Promise.resolve(Response.json({ label: "Deposit" }));
  });
  // #when a change is signed and sent
  await signAndRelay({ transaction: "unsigned" } as Prepared, ASKS, { sign: (transaction) => Promise.resolve(`${transaction}, signed`), signAuth: never, onSigned: () => undefined });
  // #then the signed one was posted
  assert.deepEqual(bodies, [{ transaction: "unsigned, signed" }]);
});

test("a passkey is given what the owner asked for along with the entries to sign", async () => {
  // #given a passkey owner
  const seen: unknown[] = [];
  mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ success: true, data: { hash: "h", status: "SUCCESS", ledger: 1 } })));
  // #when a change is signed and sent
  await signAndRelay({ label: "Remove", signer: "C", func: "f", auth: ["entry"] }, ASKS, { sign: never, signAuth: (...given) => (seen.push(given), Promise.resolve(["signed"])), onSigned: () => undefined });
  // #then the signer could check the entries against it
  assert.deepEqual(seen, [[["entry"], "Remove", ASKS]]);
});

test("nothing is sent when the owner doesn't sign", async () => {
  // #given an owner who closes the wallet
  const fetched = mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({})));
  const closed = signAndRelay({ transaction: "unsigned" } as Prepared, ASKS, { sign: () => Promise.reject(new Error("closed")), signAuth: never, onSigned: never });
  await assert.rejects(closed);
  // #then the API heard nothing
  assert.equal(fetched.mock.callCount(), 0);
});
