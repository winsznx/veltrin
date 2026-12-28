import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { isAttested, waitForMessage } from "./iris.ts";

const ATTESTED = { status: "complete", message: "0x01", attestation: "0x02" };

afterEach(() => mock.restoreAll());

test("a poll Circle doesn't answer in time is polled again until the deadline", async () => {
  // #given Circle times out once, then answers with the attested message
  let polls = 0;
  mock.method(globalThis, "fetch", async () => {
    polls += 1;
    if (polls === 1) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return new Response(JSON.stringify({ messages: [ATTESTED] }));
  });

  // #when the burn's message is awaited
  const message = await waitForMessage(6, "0xburn", 30_000, isAttested);

  // #then the second poll's answer comes back
  assert.deepEqual([polls, message.status], [2, "complete"]);
});

test("any other failure still stops the wait", async () => {
  // #given Circle answers with a server error
  mock.method(globalThis, "fetch", async () => new Response("down", { status: 500 }));

  // #then waiting fails at once, naming the status
  await assert.rejects(waitForMessage(6, "0xburn", 30_000, isAttested), /Iris answered 500/);
});
