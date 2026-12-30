import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair, Networks, StrKey } from "@stellar/stellar-sdk";
import { SMART_ACCOUNT_WASM } from "@veltrin/chains/network";
import { Unconfirmed } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { reserveSponsorship, settleSponsorship } from "@veltrin/store/sponsored";
import { temporaryDatabase } from "@veltrin/store/testing";
import { RELAY_CAPS, type Assembled } from "./fee-relay.ts";
import { RequestError } from "./payments.ts";
import { STARTER_LIMITS, StarterFunds, type StarterChain, type StarterLimits, type StarterOutcome } from "./starter-funds.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const XLM = 10_000_000n;
const PAYER = Keypair.random().publicKey();
const contract = (): string => StrKey.encodeContract(randomBytes(32));

interface Fake {
  chain: StarterChain;
  /** Every transfer sent, by account. */
  sent: string[];
  /** The most transfers that were ever being sent at once. */
  busiest(): number;
}

interface FakeOptions {
  network?: string;
  balance?: bigint;
  wasm?: string;
  send?: (assembled: Assembled) => Promise<{ status: string }>;
  outcome?: (hash: string) => StarterOutcome;
}

function fakeChain(options: FakeOptions = {}): Fake {
  const sent: string[] = [];
  const accountOf = new Map<string, string>();
  let sending = 0;
  let busiest = 0;
  const chain: StarterChain = {
    payer: PAYER,
    network: async () => options.network ?? Networks.TESTNET,
    wasmOf: async () => options.wasm ?? SMART_ACCOUNT_WASM,
    balance: async () => options.balance ?? 10_000n * XLM,
    assemble: async (account) => {
      const hash = randomBytes(32).toString("hex");
      accountOf.set(hash, account);
      return { hash, maxFee: 100_000n, validUntil: new Date(Date.now() + 60_000), envelope: "" };
    },
    send: async (assembled) => {
      sending += 1;
      busiest = Math.max(busiest, sending);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const { status } = options.send ? await options.send(assembled) : { status: "SUCCESS" };
        sent.push(accountOf.get(assembled.hash) ?? "");
        return { hash: assembled.hash, status, ledger: 9, charged: 50_000n };
      } finally {
        sending -= 1;
      }
    },
    outcome: async (hash) => options.outcome?.(hash) ?? { status: "pending" },
  };
  return { chain, sent, busiest: () => busiest };
}

/** A queue like the fee relay's: one piece of work at a time. */
function queue(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => undefined);
    return next;
  };
}

/** An account Veltrin's fee relay deployed, as /start makes one. */
async function madeOnStart(db: Database = sql): Promise<string> {
  const account = contract();
  const hash = randomBytes(32).toString("hex");
  await reserveSponsorship(db, { hash, contract: PAYER, maxFee: 1n, validUntil: new Date(), deployed: account }, { ...RELAY_CAPS, perHour: 10_000, perContractPerHour: 10_000 }, new Date());
  await settleSponsorship(db, hash, { charged: 1n, succeeded: true }, new Date());
  return account;
}

const funds = (fake: Fake, db: Database = sql, limits: StarterLimits = STARTER_LIMITS, passphrase: string = Networks.TESTNET) =>
  new StarterFunds(db, fake.chain, queue(), limits, passphrase);

async function refusal(promise: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RequestError) return { status: error.status, message: error.message };
    throw error;
  }
  throw new Error("it was sent");
}

test("an account made on /start is sent 20 XLM, and its status shows the landed transfer", async () => {
  // #given an account Veltrin's relay deployed
  const fake = fakeChain();
  const starter = funds(fake);
  const account = await madeOnStart();

  // #when it asks for starter XLM
  await starter.send(account);

  // #then 20 XLM went to it and landed
  const status = await starter.status(account);
  assert.deepEqual([fake.sent, status.amount, status.sent?.landed], [[account], "20", true]);
});

test("asking again after the XLM landed sends nothing more", async () => {
  // #given an account that was sent its starter XLM
  const fake = fakeChain();
  const starter = funds(fake);
  const account = await madeOnStart();
  const first = await starter.send(account);

  // #when it asks twice more
  const again = [await starter.send(account), await starter.send(account)];

  // #then it was sent once, and every answer names the first transfer
  assert.deepEqual([fake.sent.length, ...again.map((answer) => answer.sent?.tx)], [1, first.sent?.tx, first.sent?.tx]);
});

test("two tabs asking at once for one account send it XLM once", async () => {
  // #given an account made on /start
  const fake = fakeChain();
  const starter = funds(fake);
  const account = await madeOnStart();

  // #when two asks arrive together
  await Promise.all([starter.send(account), starter.send(account)]);

  // #then one transfer went out
  assert.equal(fake.sent.length, 1);
});

test("transfers for several accounts go out one at a time on the fee account", async () => {
  // #given three accounts made on /start
  const fake = fakeChain();
  const starter = funds(fake);
  const accounts = await Promise.all([madeOnStart(), madeOnStart(), madeOnStart()]);

  // #when all three ask at once
  await Promise.all(accounts.map((account) => starter.send(account)));

  // #then all three were sent, never two at the same time
  assert.deepEqual([fake.sent.length, fake.busiest()], [3, 1]);
});

test("an account the fee relay never deployed is refused", async () => {
  // #given a smart account made somewhere other than /start
  const fake = fakeChain();

  // #when it asks for starter XLM
  const refused = await refusal(funds(fake).send(contract()));

  // #then it's refused and nothing was sent
  assert.deepEqual([refused.status, fake.sent.length], [403, 0]);
});

test("a contract the relay deployed that isn't a smart account is refused", async () => {
  // #given a vault, which the relay also deploys
  const fake = fakeChain({ wasm: "ab".repeat(32) });

  // #when it asks for starter XLM
  const refused = await refusal(funds(fake).send(await madeOnStart()));

  // #then it's refused
  assert.equal(refused.status, 403);
});

test("a server configured for another network refuses before reading anything", async () => {
  // #given a server whose passphrase is mainnet's
  const fake = fakeChain();
  const starter = funds(fake, sql, STARTER_LIMITS, Networks.PUBLIC);

  // #when an account made on /start asks
  const refused = await refusal(starter.send(await madeOnStart()));

  // #then it's refused as not testnet, and nothing was sent
  assert.deepEqual([refused.status, fake.sent.length], [503, 0]);
});

test("a server whose RPC answers for another network refuses", async () => {
  // #given a testnet config whose RPC serves mainnet
  const fake = fakeChain({ network: Networks.PUBLIC });

  // #when an account made on /start asks
  const refused = await refusal(funds(fake).send(await madeOnStart()));

  // #then it's refused and nothing was sent
  assert.deepEqual([refused.status, fake.sent.length], [503, 0]);
});

test("once the day's cap is sent, the next account is refused and told to use a wallet", async () => {
  // #given a database of its own and a cap of 40 XLM a day, already sent to two accounts
  const own = await temporaryDatabase();
  const fake = fakeChain();
  const starter = funds(fake, own.sql, { ...STARTER_LIMITS, perDay: 40n * XLM });
  for (const account of [await madeOnStart(own.sql), await madeOnStart(own.sql)]) await starter.send(account);

  // #when a third account asks
  const refused = await refusal(starter.send(await madeOnStart(own.sql)));

  // #then it's refused for the day and pointed at a wallet, and two transfers went out
  assert.deepEqual([refused.status, /from any wallet/.test(refused.message), fake.sent.length], [429, true, 2]);
  await own.drop();
});

test("once the day's cap is sent, an account's status says so", async () => {
  // #given a database of its own whose 20 XLM daily cap is spent
  const own = await temporaryDatabase();
  const starter = funds(fakeChain(), own.sql, { ...STARTER_LIMITS, perDay: 20n * XLM });
  await starter.send(await madeOnStart(own.sql));

  // #when another account made on /start reads its status
  const status = await starter.status(await madeOnStart(own.sql));

  // #then it's blocked for the day
  assert.equal(status.blocked, "day");
  await own.drop();
});

test("a send that would take the fee account under its floor is refused and logged", async () => {
  // #given a fee account holding 1,010 XLM against a 1,000 XLM floor, and a log to read
  const fake = fakeChain({ balance: 1_010n * XLM });
  const logged: string[] = [];
  const error = console.error;
  console.error = (line: unknown) => void logged.push(String(line));

  // #when an account made on /start asks
  let refused;
  try {
    refused = await refusal(funds(fake).send(await madeOnStart()));
  } finally {
    console.error = error;
  }

  // #then it's refused, nothing was sent, and the API logged why
  assert.deepEqual([refused.status, fake.sent.length, logged.some((line) => line.startsWith("starter XLM stopped"))], [503, 0, true]);
});

test("below the floor, an account's status says Veltrin isn't sending", async () => {
  // #given a fee account holding 1,010 XLM against a 1,000 XLM floor
  const starter = funds(fakeChain({ balance: 1_010n * XLM }));

  // #when an account made on /start reads its status
  const status = await starter.status(await madeOnStart());

  // #then it's blocked by the floor
  assert.equal(status.blocked, "floor");
});

test("an account not made on /start reads as blocked, and one that is reads as open", async () => {
  // #given one account the relay deployed and one it didn't
  const starter = funds(fakeChain());

  // #when both read their status
  const blocked = [(await starter.status(contract())).blocked, (await starter.status(await madeOnStart())).blocked];

  // #then only the other one is blocked
  assert.deepEqual(blocked, ["account", null]);
});

test("a transfer accepted but not yet landed stays booked, and shows as landed once the chain has it", async () => {
  // #given a chain that accepts the transfer without a ledger in time, then reports it landed
  let landed = false;
  const fake = fakeChain({
    send: async () => {
      throw new Unconfirmed("unresolved");
    },
    outcome: () => (landed ? { status: "landed", ledger: 11, charged: 60_000n } : { status: "pending" }),
  });
  const starter = funds(fake);
  const account = await madeOnStart();

  // #when it's sent, asked again while pending, and read once the chain has it
  const first = await starter.send(account);
  const pending = await starter.send(account);
  landed = true;
  const after = await starter.status(account);

  // #then the retry named the same transfer, and the status shows it landed in ledger 11
  assert.deepEqual([pending.sent?.tx === first.sent?.tx, pending.sent?.landed, after.sent?.ledger], [true, false, 11]);
});

test("a transfer that failed on the ledger is let go, so asking again sends one", async () => {
  // #given a chain whose first transfer fails on the ledger
  let failures = 1;
  const fake = fakeChain({ send: async () => ({ status: failures-- > 0 ? "FAILED" : "SUCCESS" }) });
  const starter = funds(fake);
  const account = await madeOnStart();

  // #when it asks, is refused, and asks again
  await refusal(starter.send(account));
  const second = await starter.send(account);

  // #then the second ask landed
  assert.equal(second.sent?.landed, true);
});

test("a transfer the network may have lost is sent again only once the chain shows it expired", async () => {
  // #given a chain that never confirms the first transfer, then reports it expired
  let expired = false;
  let sends = 0;
  const fake = fakeChain({
    send: async () => {
      sends += 1;
      if (sends === 1) throw new Error("socket hang up");
      return { status: "SUCCESS" };
    },
    outcome: () => (expired ? { status: "expired" } : { status: "pending" }),
  });
  const starter = funds(fake);
  const account = await madeOnStart();

  // #when it asks, asks again while the first may still land, and asks once it expired
  await starter.send(account);
  const meanwhile = await starter.send(account);
  expired = true;
  const after = await starter.send(account);

  // #then the second ask sent nothing new, and the third sent the one transfer that landed
  assert.deepEqual([meanwhile.sent?.landed, sends, after.sent?.landed], [false, 2, true]);
});
