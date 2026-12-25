import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { knownVaults, payoutsOutsideApp, type OutsidePayout, readCursor, refusalsOutsideApp, saveEvents, saveRefusals, type Refusal, type VaultEvent } from "./chain-activity.ts";
import type { Database } from "./database.ts";
import { listByVault, register, relaysOutsideApp } from "./transfers.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const VAULT = "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6";
const OTHER_VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const APP_TX = "a".repeat(64);
const DIRECT_TX = "b".repeat(64);

const paidOut = (id: string, txHash: string, at: string, vault = VAULT): VaultEvent => ({
  id,
  vault,
  ledger: 6_426_900,
  txHash,
  name: "paid_out",
  topics: ["paid_out", 6, "00".repeat(32)],
  data: { amount: "10000000", borrowed: "0", sold: "0" },
  at: new Date(at),
});

const refusal = (txHash: string, at: string): Refusal => ({
  txHash,
  vault: VAULT,
  signer: "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF",
  byOwner: false,
  call: "withdraw_cash",
  result: "invokeHostFunctionTrapped",
  ledger: 6_426_965,
  at: new Date(at),
});

const registerPayout = (sourceTx: string) =>
  register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx,
    sourceValidUntil: null,
    vault: VAULT,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 1_000_000n,
  });

test("a payout the app registered isn't listed as made outside it", async () => {
  // #given one payout through the app and one signed directly, both seen on chain
  await registerPayout(APP_TX);
  await saveEvents(sql, [paidOut("1", APP_TX, "2026-12-25T00:20:00Z"), paidOut("2", DIRECT_TX, "2026-12-25T00:21:00Z")], {
    source: `events:${VAULT}`,
    position: "cursor-1",
  });

  // #when the vault's payouts outside the app are listed
  const outside = await payoutsOutsideApp(sql, VAULT, 10);

  // #then only the direct one is there, and the reader's place is kept
  assert.deepEqual(
    outside.map(({ txHash }) => txHash),
    [DIRECT_TX],
  );
  assert.equal(await readCursor(sql, `events:${VAULT}`), "cursor-1");
});

test("reading the same page twice keeps one copy and moves the cursor on", async () => {
  // #given a page already saved
  const page = [paidOut("3", "c".repeat(64), "2026-12-25T00:22:00Z", OTHER_VAULT)];
  await saveEvents(sql, page, { source: `events:${OTHER_VAULT}`, position: "cursor-1" });

  // #when a restarted worker saves it again
  await saveEvents(sql, page, { source: `events:${OTHER_VAULT}`, position: "cursor-2" });

  // #then the event is stored once and the cursor is the newer one
  assert.equal((await payoutsOutsideApp(sql, OTHER_VAULT, 10)).length, 1);
  assert.equal(await readCursor(sql, `events:${OTHER_VAULT}`), "cursor-2");
});

test("refusals list newest first, without one the app sent itself", async () => {
  // #given two refusals read from Horizon, one of them a payment the app registered that failed
  const appFailure = "d".repeat(64);
  await registerPayout(appFailure);
  await saveRefusals(sql, [refusal("e".repeat(64), "2026-12-25T00:28:00Z"), refusal(appFailure, "2026-12-25T00:29:00Z")], {
    source: "horizon:GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF",
    position: "27603604487614464",
  });

  // #when the vault's refusals are listed
  const refused = await refusalsOutsideApp(sql, VAULT, 10);

  // #then only the one the app didn't send is there
  assert.deepEqual(
    refused.map(({ txHash, byOwner }) => ({ txHash, byOwner })),
    [{ txHash: "e".repeat(64), byOwner: false }],
  );
});

test("known vaults come from the app's own records", async () => {
  // #given payments registered for one vault and events stored for another
  // #when the vaults to follow are listed
  const vaults = await knownVaults(sql);

  // #then only the vault with a payment is known, since events alone don't make a vault known
  assert.deepEqual(vaults, [VAULT]);
});

test("a payout read from the chain is registered once, dated when it landed, and never over the app's own", async () => {
  // #given the app's payout and a direct one, both read from the chain with the page that holds them
  const outside = (sourceTx: string, at: string): OutsidePayout => ({
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 3,
    sourceTx,
    sourceValidUntil: new Date(at),
    vault: VAULT,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 3_080_149n,
    at: new Date(at),
  });
  const direct = "f".repeat(64);
  const page = [outside(APP_TX, "2026-12-25T00:20:00Z"), outside(direct, "2026-12-25T00:22:14Z")];

  // #when the page is saved twice
  await saveEvents(sql, [], { source: `events:${VAULT}`, position: "cursor-3" }, page);
  await saveEvents(sql, [], { source: `events:${VAULT}`, position: "cursor-3" }, page);

  // #then the direct payout is one transfer made outside the app, dated by its burn, and the app's stays the app's
  const transfers = await listByVault(sql, VAULT, 50);
  assert.deepEqual(
    transfers.filter(({ sourceTx }) => sourceTx === direct || sourceTx === APP_TX).map(({ sourceTx, madeOutsideApp, createdAt }) => ({ sourceTx, madeOutsideApp, createdAt })),
    [
      { sourceTx: APP_TX, madeOutsideApp: false, createdAt: transfers.find(({ sourceTx }) => sourceTx === APP_TX)!.createdAt },
      { sourceTx: direct, madeOutsideApp: true, createdAt: new Date("2026-12-25T00:22:14Z") },
    ],
  );
});

test("a payout read from the chain hours after its burn records when the worker began following it", async () => {
  // #given a direct payout whose burn landed hours before the worker read it
  const sourceTx = "c0".repeat(32);
  const burnedAt = new Date("2026-12-25T00:53:19Z");
  const readFrom = new Date();

  // #when it is registered
  await saveEvents(sql, [], { source: `events:${OTHER_VAULT}`, position: "cursor-late" }, [
    {
      direction: "out",
      speed: "standard",
      sourceDomain: 27,
      destinationDomain: 6,
      sourceTx,
      sourceValidUntil: burnedAt,
      vault: OTHER_VAULT,
      recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
      invoice: null,
      amount: 1_052_668n,
      at: burnedAt,
    },
  ]);

  // #then it keeps its burn's time and also says when the worker took it up
  const [registered] = (await listByVault(sql, OTHER_VAULT, 50)).filter((transfer) => transfer.sourceTx === sourceTx);
  assert.ok(registered && registered.createdAt.getTime() === burnedAt.getTime() && registered.followedAt !== null && registered.followedAt >= readFrom);
});

test("a payout the app registered has no time the worker began following it", async () => {
  // #given the app's own payout from the earlier tests
  // #when the vault's transfers are read
  const transfers = await listByVault(sql, VAULT, 50);

  // #then the app's payout was followed from the start, so there is no later time to show
  assert.equal(transfers.find(({ sourceTx }) => sourceTx === APP_TX)?.followedAt, null);
});

test("the worker's own relays of payouts made outside the app are counted per vault, once each", async () => {
  // #given two direct payouts on a vault, one relayed twice by the worker and one not relayed
  const vault = "CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT";
  const direct = (sourceTx: string): OutsidePayout => ({
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx,
    sourceValidUntil: new Date(),
    vault,
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    invoice: null,
    amount: 1_000_000n,
    at: new Date(),
  });
  await saveEvents(sql, [], { source: `events:${vault}`, position: "cursor-relays" }, [direct("d1".repeat(32)), direct("d2".repeat(32))]);
  const [relayed, waiting] = (await listByVault(sql, vault, 50)).sort((a, b) => a.sourceTx.localeCompare(b.sourceTx));
  for (let attempt = 0; attempt < 2; attempt++) {
    await sql`INSERT INTO transfer_events (transfer_id, to_state, at) VALUES (${relayed!.id}, 'DESTINATION_SUBMITTING', now())`;
  }

  // #when the relays since an hour ago are counted, for the waiting one and for the relayed one itself
  const since = new Date(Date.now() - 3_600_000);
  const counts = [await relaysOutsideApp(sql, vault, since, waiting!.id), await relaysOutsideApp(sql, vault, since, relayed!.id)];

  // #then the relayed payout counts once, and never against itself
  assert.deepEqual(counts, [1, 0]);
});
