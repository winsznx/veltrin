import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readCursor, refusalsOutsideApp, saveEvents, saveRefusals, type VaultEvent } from "@veltrin/store/chain-activity";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { listByVault, register } from "@veltrin/store/transfers";
import { cursorLedger, followOnce, payoutOf, type ChainHistory, type FailedCall, type Page } from "./follow.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => {
  ({ sql, drop } = await temporaryDatabase());
  await register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: "a".repeat(64),
    sourceValidUntil: null,
    vault: VAULT,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 1_000_000n,
  });
});
after(() => drop());

const VAULT = "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6";
const OWNER = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";
const PAYER = "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF";
const OLDEST = 6_306_841;
const quiet = () => undefined;

/** An RPC cursor into `ledger`, the way the RPC encodes it. */
const cursorAt = (ledger: number) => `${(BigInt(ledger) << 32n).toString().padStart(19, "0")}-0000000001`;

const paidOut = (txHash: string, ledger: number): VaultEvent => ({
  id: `${cursorAt(ledger)}-${txHash.slice(0, 4)}`,
  vault: VAULT,
  ledger,
  txHash,
  name: "paid_out",
  topics: ["paid_out", 6, "00".repeat(32)],
  data: { amount: "10000000", borrowed: "0", sold: "0" },
  at: new Date("2026-12-25T00:30:00Z"),
});

const failed = (signer: string, contract: string, txHash: string): FailedCall => ({
  txHash,
  signer,
  contract,
  call: "withdraw_cash",
  result: "invokeHostFunctionTrapped",
  ledger: 6_426_965,
  at: new Date("2026-12-25T00:28:04Z"),
});

/** A chain whose history is fixed lists, recording where each event read started. Horizon pages repeat, as saving ignores repeats. */
function fakeHistory(events: VaultEvent[], calls: Record<string, FailedCall[]>, owner: () => Promise<string> = async () => OWNER) {
  const eventReads: ({ cursor: string } | { startLedger: number })[] = [];
  const history: ChainHistory = {
    oldestLedger: async () => OLDEST,
    async events(_vault, from) {
      eventReads.push(from);
      const after = "cursor" in from ? cursorLedger(from.cursor) : from.startLedger - 1;
      const items = events.filter(({ ledger }) => ledger > after);
      const last = items.at(-1)?.ledger ?? after + 1;
      return { items, cursor: cursorAt(last), full: false } satisfies Page<VaultEvent>;
    },
    ownerOf: owner,
    async failedCalls(account) {
      return { items: calls[account] ?? [], cursor: "27603604487614464", full: false };
    },
  };
  return { history, eventReads };
}

test("a vault's events are read from the RPC's oldest ledger once, then from where the last pass stopped", async () => {
  // #given a known vault with one payout the app made and one signed directly
  const { history, eventReads } = fakeHistory([paidOut("a".repeat(64), 6_426_900), paidOut("b".repeat(64), 6_426_950)], {});

  // #when the worker follows it twice
  await followOnce(sql, { history, accounts: [] }, new Map(), quiet);
  await followOnce(sql, { history, accounts: [] }, new Map(), quiet);

  // #then the backfill started at the oldest ledger, the second pass at the saved cursor, and the direct payout is a transfer to follow, made outside the app
  const transfers = await listByVault(sql, VAULT, 10);
  assert.deepEqual(
    { reads: eventReads, transfers: transfers.map(({ sourceTx, madeOutsideApp, state }) => ({ sourceTx, madeOutsideApp, state })).sort((a, b) => a.sourceTx.localeCompare(b.sourceTx)) },
    {
      reads: [{ startLedger: OLDEST }, { cursor: cursorAt(6_426_950) }],
      transfers: [
        { sourceTx: "a".repeat(64), madeOutsideApp: false, state: "SOURCE_SUBMITTING" },
        { sourceTx: "b".repeat(64), madeOutsideApp: true, state: "SOURCE_SUBMITTING" },
      ],
    },
  );
});

test("refused calls are kept for the vault's owner and the extra accounts, and only for followed vaults", async () => {
  // #given the owner and the payer each have a failed call on the vault, and the payer one on another contract
  const other = "CBE4MCWSDG36WXWZSVEUBLKIUVHHFE5PC6WTRLAZWTDQAWE4R4ZBCNCW";
  const { history } = fakeHistory([], {
    [OWNER]: [failed(OWNER, VAULT, "c".repeat(64))],
    [PAYER]: [failed(PAYER, VAULT, "d".repeat(64)), failed(PAYER, other, "e".repeat(64))],
  });

  // #when the worker follows with the payer as an extra account
  await followOnce(sql, { history, accounts: [PAYER] }, new Map(), quiet);

  // #then both refusals on the vault are stored, each marked by whether the owner signed it
  assert.deepEqual(
    (await refusalsOutsideApp(sql, VAULT, 10)).map(({ txHash, byOwner }) => ({ txHash, byOwner })).sort((a, b) => a.txHash.localeCompare(b.txHash)),
    [
      { txHash: "c".repeat(64), byOwner: true },
      { txHash: "d".repeat(64), byOwner: false },
    ],
  );
});

test("a cursor older than the RPC still holds starts again from the oldest ledger", async () => {
  // #given a cursor saved before the worker was down for longer than the RPC's window
  const stale = await temporaryDatabase();
  await register(stale.sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: "f".repeat(64),
    sourceValidUntil: null,
    vault: VAULT,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 1_000_000n,
  });
  const { history, eventReads } = fakeHistory([], {});
  await followOnce(stale.sql, { history: { ...history, oldestLedger: async () => 100 }, accounts: [] }, new Map(), quiet);

  // #when the RPC's oldest ledger has since moved past it
  await followOnce(stale.sql, { history, accounts: [] }, new Map(), quiet);
  await stale.drop();

  // #then the read starts at the oldest ledger instead of failing on the old cursor
  assert.deepEqual(eventReads.at(-1), { startLedger: OLDEST });
});

test("a source that fails is logged and the others are still read", async () => {
  // #given an owner that can't be read, and a payer with a refusal
  const logged: string[] = [];
  const { history } = fakeHistory([], { [PAYER]: [failed(PAYER, VAULT, "1".repeat(64))] }, async () => {
    throw new Error("the RPC timed out");
  });

  // #when the worker follows
  await followOnce(sql, { history, accounts: [PAYER] }, new Map([[VAULT, OWNER]]), (event, detail) => logged.push(`${event} ${String(detail.source)}`));

  // #then the payer's history was still read and saved
  assert.equal(await readCursor(sql, `calls:${PAYER}`), "27603604487614464");
});

test("an RPC cursor names the ledger it points into", () => {
  // #given a cursor the RPC returned for ledger 6,426,950
  // #when its ledger is read
  // #then it's that ledger
  assert.equal(cursorLedger(cursorAt(6_426_950)), 6_426_950);
});

test("a PaidOut event becomes a payment to follow, with the burn's amount, recipient and landing time", () => {
  // #given the Arbitrum Sepolia payout new-chain.ts signed straight to the demo vault
  const event: VaultEvent = {
    ...paidOut("4703e422".padEnd(64, "0"), 6_426_837),
    topics: ["paid_out", 3, "0000000000000000000000009d1422e3cc4ff32d34b703be6c0d0b15539352e7"],
    data: { amount: "30801490", borrowed: "15400745", sold: "15554753" },
  };

  // #when it's read as a payment
  const payout = payoutOf(event);

  // #then it burned 3.080149 USDC from Stellar to the checksummed recipient on Arbitrum Sepolia, and could land no later than it did
  assert.deepEqual(
    payout && { to: payout.destinationDomain, recipient: payout.recipient, amount: payout.amount, validUntil: payout.sourceValidUntil },
    { to: 3, recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7", amount: 3_080_149n, validUntil: event.at },
  );
});

test("a payout to a chain the registry doesn't know stays an event", () => {
  // #given a PaidOut event to CCTP domain 99
  // #when it's read as a payment
  // #then there is none to follow
  assert.equal(payoutOf({ ...paidOut("9".repeat(64), 6_426_837), topics: ["paid_out", 99, "00".repeat(32)] }), undefined);
});

test("a vault owned by a smart account reads no refused calls from Horizon, which keeps no history for contracts", async () => {
  // #given a vault whose owner is a smart account, and a Horizon that answers 400 for a contract's transactions
  const SMART_ACCOUNT = "CDPYD3Z67GTNV3G725G7ITRFJI2TXJDNTL6E5Z2GL3FGY3QNJGSIP743";
  const asked: string[] = [];
  const failures: string[] = [];
  const { history } = fakeHistory([], {});
  const horizon: ChainHistory = {
    ...history,
    async failedCalls(account) {
      asked.push(account);
      if (!account.startsWith("G")) throw new Error(`Horizon answered 400 for ${account}'s transactions`);
      return { items: [], cursor: "27603604487614464", full: false };
    },
  };

  // #when the worker follows
  await followOnce(sql, { history: horizon, accounts: [PAYER] }, new Map([[VAULT, SMART_ACCOUNT]]), (event, detail) => {
    if (event === "follow failed") failures.push(String(detail.source));
  });

  // #then only the Stellar account's history was asked for, and nothing failed
  assert.deepEqual({ asked: [...new Set(asked)], failures }, { asked: [PAYER], failures: [] });
});

test("a vault the app learns of late gets its owner's earlier refusals, read from the start of Horizon once", async () => {
  // #given the owner's history was already followed past a refusal on a vault the app didn't know yet
  const late = await temporaryDatabase();
  const NEW_VAULT = "CBE4MCWSDG36WXWZSVEUBLKIUVHHFE5PC6WTRLAZWTDQAWE4R4ZBCNCW";
  await saveRefusals(late.sql, [], { source: `calls:${OWNER}`, position: "27603604487614464" });
  await register(late.sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: "8".repeat(64),
    sourceValidUntil: null,
    vault: NEW_VAULT,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 1_000_000n,
  });
  const fromStart: string[] = [];
  const { history } = fakeHistory([], {});
  const horizon: ChainHistory = {
    ...history,
    async failedCalls(account, cursor) {
      if (cursor !== null) return { items: [], cursor, full: false };
      fromStart.push(account);
      return { items: [failed(OWNER, NEW_VAULT, "7".repeat(64))], cursor: "27603604487614464", full: false };
    },
  };

  // #when the worker follows twice
  await followOnce(late.sql, { history: horizon, accounts: [] }, new Map(), quiet);
  await followOnce(late.sql, { history: horizon, accounts: [] }, new Map(), quiet);
  const refused = await refusalsOutsideApp(late.sql, NEW_VAULT, 10);
  await late.drop();

  // #then the earlier refusal is listed, and the owner's history was read from the start only once
  assert.deepEqual({ refused: refused.map(({ txHash, byOwner }) => ({ txHash, byOwner })), fromStart }, { refused: [{ txHash: "7".repeat(64), byOwner: true }], fromStart: [OWNER] });
});

test("a payout stored as an event before payouts were followed gets followed on the next pass", async () => {
  // #given a direct payout's event saved with no transfer, as the first version of the worker did
  const earlier = await temporaryDatabase();
  await register(earlier.sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: "6".repeat(64),
    sourceValidUntil: null,
    vault: VAULT,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 1_000_000n,
  });
  await saveEvents(earlier.sql, [paidOut("4".repeat(64), 6_426_837)], { source: `events:${VAULT}`, position: cursorAt(6_426_837) });
  const { history } = fakeHistory([], {});

  // #when the worker follows
  await followOnce(earlier.sql, { history, accounts: [] }, new Map(), quiet);
  const followed = (await listByVault(earlier.sql, VAULT, 10)).find(({ sourceTx }) => sourceTx === "4".repeat(64));
  await earlier.drop();

  // #then the payout is a transfer to follow, made outside the app
  assert.equal(followed?.madeOutsideApp, true);
});
