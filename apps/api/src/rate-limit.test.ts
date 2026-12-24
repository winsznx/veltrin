import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { RateLimiter, clientOf } from "./rate-limit.ts";

const limit = { burst: 3, perMinute: 6 };

test("a client gets its burst, then waits for the next token", () => {
  const limiter = new RateLimiter(limit);
  assert.deepEqual([0, 1, 2, 3].map(() => limiter.take("a", 0)), [0, 0, 0, 10]);
  assert.equal(limiter.take("a", 9_000), 1);
  assert.equal(limiter.take("a", 10_000), 0);
});

test("one client running out does not slow another", () => {
  const limiter = new RateLimiter(limit);
  for (let i = 0; i < 4; i += 1) limiter.take("a", 0);
  assert.equal(limiter.take("b", 0), 0);
});

test("the allowance never refills past the burst", () => {
  const limiter = new RateLimiter(limit);
  limiter.take("a", 0);
  assert.deepEqual([0, 1, 2, 3].map(() => limiter.take("a", 3_600_000)), [0, 0, 0, 10]);
});

const request = (headers: Record<string, string>, remoteAddress = "127.0.0.1") =>
  ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;

test("behind a trusted proxy, the client is the last address it forwarded", () => {
  // #given the API runs behind Caddy
  // #when a request arrives with a forwarded chain, or none
  // #then the proxy's own entry wins, and the socket stands in when there is no header
  assert.equal(clientOf(request({ "x-forwarded-for": "203.0.113.9" }), true), "203.0.113.9");
  assert.equal(clientOf(request({ "x-forwarded-for": "198.51.100.1, 203.0.113.9" }), true), "203.0.113.9");
  assert.equal(clientOf(request({}, "192.0.2.4"), true), "192.0.2.4");
});

test("without a trusted proxy, a forwarded header is ignored", () => {
  // #given no proxy in front of the API
  // #when a client sends a new X-Forwarded-For on every request
  // #then it is still limited by its socket address
  assert.equal(clientOf(request({ "x-forwarded-for": "203.0.113.9" }, "192.0.2.4"), false), "192.0.2.4");
  assert.equal(clientOf(request({ "x-forwarded-for": "198.51.100.7" }, "192.0.2.4"), false), "192.0.2.4");
});
