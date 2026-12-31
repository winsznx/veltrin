import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Keypair, Networks, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { isUnsent, retrying, steadyRelay, TransientHttpError, type JsonRpcRequest, type JsonRpcResponse, type NetworkEvent } from "./steady.ts";

const PRIMARY = "https://primary.test";
const FALLBACK = "https://fallback.test";

function harness(answers: (url: string, body: JsonRpcRequest) => JsonRpcResponse | Promise<JsonRpcResponse>) {
  const events: Omit<NetworkEvent, "at">[] = [];
  const posts: { url: string; method: string }[] = [];
  const relay = steadyRelay({
    primary: PRIMARY,
    fallback: FALLBACK,
    passphrase: Networks.TESTNET,
    log: (event) => events.push(event),
    pause: async () => {},
    post: async (url, body) => {
      posts.push({ url, method: body.method });
      return answers(url, body);
    },
  });
  return { relay, events, posts };
}

const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const reply = (result: Record<string, unknown>): JsonRpcResponse => ({ jsonrpc: "2.0", id: 1, result });
const call = (method: string, params?: Record<string, unknown>): JsonRpcRequest => ({ jsonrpc: "2.0", id: 1, method, params });

const accountKey = (keypair: Keypair) => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: keypair.xdrAccountId() })).toXDR("base64");
const codeKey = () => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 7) })).toXDR("base64");

function signedEnvelope(): { envelope: string; hash: string } {
  const signer = Keypair.random();
  const transaction = new TransactionBuilder(new Account(signer.publicKey(), "1"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
    .setTimeout(60)
    .build();
  transaction.sign(signer);
  return { envelope: transaction.toXDR(), hash: Buffer.from(transaction.hash()).toString("hex") };
}

test("a call that times out twice is asked again with growing waits and then answers", async () => {
  // #given a request that times out twice before it answers
  const events: Omit<NetworkEvent, "at">[] = [];
  const waits: number[] = [];
  let tries = 0;

  // #when it runs with retries
  const answer = await retrying(
    "getLatestLedger",
    async () => {
      tries++;
      if (tries <= 2) throw timeout();
      return "answered";
    },
    (error) => error instanceof DOMException,
    { log: (event) => events.push(event), pause: async (ms) => void waits.push(ms) },
  );

  // #then it answers on the third try, and both retries are logged with doubling waits
  assert.equal(answer, "answered");
  assert.deepEqual(waits, [1_000, 2_000]);
  assert.equal(events.length, 2);
  assert.ok(events.every(({ kind }) => kind === "retry"));
});

test("an error that isn't the network stops at once and logs nothing", async () => {
  // #given a request that fails for a reason a retry can't change
  const events: Omit<NetworkEvent, "at">[] = [];
  let tries = 0;

  // #when it runs with retries
  const run = retrying(
    "simulateTransaction",
    async () => {
      tries++;
      throw new Error("HostError: Error(Auth, InvalidAction)");
    },
    () => false,
    { log: (event) => events.push(event), pause: async () => {} },
  );

  // #then the error comes through on the first try
  await assert.rejects(run, /InvalidAction/);
  assert.equal(tries, 1);
  assert.deepEqual(events, []);
});

test("retries stop at the limit and the last network error comes through", async () => {
  // #given a node that only ever answers 503
  const { relay, posts } = harness(() => {
    throw new TransientHttpError("primary.test answered 503");
  });

  // #when a read is relayed
  // #then it gives up after five tries
  await assert.rejects(relay(call("getLatestLedger")), /answered 503/);
  assert.equal(posts.length, 5);
});

test("a failed simulation is passed back as the node gave it, without a retry", async () => {
  // #given a simulation the contract refuses
  const refused = reply({ error: "HostError: Error(Contract, #12)" });
  const { relay, posts, events } = harness(() => refused);

  // #when it is relayed
  const answer = await relay(call("simulateTransaction", { transaction: "AAAA" }));

  // #then the refusal is the answer, asked once
  assert.deepEqual(answer, refused);
  assert.equal(posts.length, 1);
  assert.deepEqual(events, []);
});

test("a node that says an account is missing is checked against the second node", async () => {
  // #given an account the first node can't find and the second node holds
  const key = accountKey(Keypair.random());
  const held = reply({ entries: [{ key, xdr: "AAAA" }], latestLedger: 10 });
  const { relay, events } = harness((url) => (url === PRIMARY ? reply({ entries: [], latestLedger: 9 }) : held));

  // #when its entry is read
  const answer = await relay(call("getLedgerEntries", { keys: [key] }));

  // #then the second node's answer is used and the fallback is logged
  assert.deepEqual(answer, held);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.kind, "fallback");
});

test("an account both nodes miss stays missing", async () => {
  // #given an account neither node has, such as one the run hasn't made yet
  const key = accountKey(Keypair.random());
  const empty = reply({ entries: [], latestLedger: 9 });
  const { relay, events } = harness(() => empty);

  // #when its entry is read
  const answer = await relay(call("getLedgerEntries", { keys: [key] }));

  // #then the first node's answer stands, and the check is still logged
  assert.deepEqual(answer, empty);
  assert.equal(events[0]!.kind, "fallback");
});

test("a missing entry that isn't an account doesn't ask the second node", async () => {
  // #given contract code the node doesn't have
  const { relay, posts } = harness(() => reply({ entries: [], latestLedger: 9 }));

  // #when it is read
  await relay(call("getLedgerEntries", { keys: [codeKey()] }));

  // #then only the first node is asked
  assert.deepEqual(posts, [{ url: PRIMARY, method: "getLedgerEntries" }]);
});

test("a send that times out but reached the ledger isn't sent again", async () => {
  // #given a send whose answer is lost, though the transaction landed
  const { envelope, hash } = signedEnvelope();
  const { relay, posts, events } = harness((_url, body) => {
    if (body.method === "sendTransaction") throw timeout();
    return reply({ status: "SUCCESS", latestLedger: 20, latestLedgerCloseTime: "1" });
  });

  // #when it is relayed
  const answer = await relay(call("sendTransaction", { transaction: envelope }));

  // #then the caller is told it is pending under its hash, and polls for the real result
  assert.equal(answer.result?.status, "PENDING");
  assert.equal(answer.result?.hash, hash);
  assert.deepEqual(posts.map(({ method }) => method), ["sendTransaction", "getTransaction"]);
  assert.deepEqual(events.map(({ kind }) => kind), ["retry", "recovered"]);
});

test("a send that times out and is sent again counts the node's duplicate as pending", async () => {
  // #given a send that timed out before the node queued it, then a resend the node already holds
  const { envelope, hash } = signedEnvelope();
  let sends = 0;
  const { relay } = harness((_url, body) => {
    if (body.method === "getTransaction") return reply({ status: "NOT_FOUND" });
    sends++;
    if (sends === 1) throw timeout();
    return reply({ status: "DUPLICATE", hash });
  });

  // #when it is relayed
  const answer = await relay(call("sendTransaction", { transaction: envelope }));

  // #then the one transaction is reported pending
  assert.equal(answer.result?.status, "PENDING");
  assert.equal(sends, 2);
});

test("a transaction the node rejects on the first send is passed back as rejected", async () => {
  // #given a node that refuses the transaction outright
  const { envelope } = signedEnvelope();
  const rejected = reply({ status: "ERROR", errorResultXdr: "AAAA" });
  const { relay, posts } = harness(() => rejected);

  // #when it is relayed
  const answer = await relay(call("sendTransaction", { transaction: envelope }));

  // #then the rejection stands and nothing is retried
  assert.deepEqual(answer, rejected);
  assert.equal(posts.length, 1);
});

test("a connection that was never made counts as unsent", () => {
  // #given the error fetch throws when it can't connect in time
  const error = new TypeError("fetch failed", { cause: Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" }) });

  // #when a write asks whether it can go again
  const unsent = isUnsent(error);

  // #then it can
  assert.equal(unsent, true);
});

test("a connection that dropped after it was made doesn't count as unsent", () => {
  // #given the error fetch throws when the server closes an open connection
  const error = new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });

  // #when a write asks whether it can go again
  const unsent = isUnsent(error);

  // #then it can't, because the server may have acted on it
  assert.equal(unsent, false);
});
