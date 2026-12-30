import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { api, ApiError, directionOf, type ActivityItem } from "./api.ts";

afterEach(() => mock.restoreAll());

const answer = (status: number, body: string): void => {
  mock.method(globalThis, "fetch", () => Promise.resolve(new Response(body, { status })));
};

test("a refusal keeps the API's own sentence and its status", async () => {
  // #given an API that refuses with a reason
  answer(409, JSON.stringify({ error: "the vault is paused" }));
  // #when the call is made
  // #then the error says it as a sentence, with the status
  await assert.rejects(api.get("/vaults/x"), (error) => error instanceof ApiError && error.status === 409 && error.message === "The vault is paused");
});

test("a failure that isn't JSON says which status came back", async () => {
  // #given a proxy's HTML error page
  answer(502, "<html>Bad gateway</html>");
  // #then the error names the status instead of failing to parse
  await assert.rejects(api.get("/status"), { message: "The server answered 502" });
});

test("a request that never reaches the server has status 0, so nothing reads it as a refusal", async () => {
  // #given a network that's down
  mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("fetch failed")));
  // #then the error isn't an answer from the API
  await assert.rejects(api.get("/status"), (error) => error instanceof ApiError && error.status === 0);
});

test("a post sends its body as JSON", async () => {
  // #given an API that answers
  const sent: RequestInit[] = [];
  mock.method(globalThis, "fetch", (_: string, init: RequestInit) => {
    sent.push(init);
    return Promise.resolve(Response.json({}));
  });
  // #when a body is posted
  await api.post("/quotes", { amount: "5" });
  // #then it goes as JSON
  assert.deepEqual([sent[0]?.method, sent[0]?.body], ["POST", '{"amount":"5"}']);
});

test("a refused call moved no money either way", () => {
  // #given a call the vault refused
  const refused = { kind: "refusal" } as ActivityItem;
  // #then it has no direction
  assert.equal(directionOf(refused), null);
});
