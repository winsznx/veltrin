import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { saveEvents, saveRefusals, type VaultEvent } from "@veltrin/store/chain-activity";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { register } from "@veltrin/store/transfers";
import { payoutOutsideApp } from "./chain-activity.ts";
import { readActivity } from "./vaults.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const VAULT = "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6";
const APP_TX = "90790a4a".padEnd(64, "0");
const DIRECT_TX = "4703e422".padEnd(64, "0");
const REFUSED_TX = "c27c7cee2e44b047ac09b65913d047ca7c04ea84b3e707310e1ba586049cecd2";

/** The Arbitrum Sepolia payout new-chain.ts signed straight from the owner's key on 25 Dec 2026, as the worker stored it. */
const DIRECT: VaultEvent = {
  id: "0027603059026681856-0000000001",
  vault: VAULT,
  ledger: 6_426_837,
  txHash: DIRECT_TX,
  name: "paid_out",
  topics: ["paid_out", 3, "0000000000000000000000009d1422e3cc4ff32d34b703be6c0d0b15539352e7"],
  data: { amount: "30801490", borrowed: "15400745", sold: "15554753" },
  at: new Date("2026-12-25T00:22:14Z"),
};

test("a payout made outside the app names its chain, recipient and amounts in USDC", () => {
  // #given a stored PaidOut event
  // #when it's shown as activity
  const entry = payoutOutsideApp(DIRECT);

  // #then the recipient is the checksummed EVM address and amounts have six decimals
  assert.deepEqual(
    { chain: entry.chain, recipient: entry.recipient, sent: entry.sent, borrowed: entry.borrowed, sold: entry.sold, url: entry.transaction.url },
    {
      chain: { key: "arbitrum-sepolia", name: "Arbitrum Sepolia" },
      recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
      sent: "3.080149",
      borrowed: "1.540074",
      sold: "1.555475",
      url: `https://stellar.expert/explorer/testnet/tx/${DIRECT_TX}`,
    },
  );
});

test("the activity lists app payments beside what the chain shows the app didn't make, newest first", async () => {
  // #given a payout through the app, the same payout's event, a direct payout and a refused call
  await register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: APP_TX,
    sourceValidUntil: null,
    vault: VAULT,
    recipient: "0xBcbf67138EA52CDd06E80f9403DE60B512c28C96",
    invoice: null,
    amount: 25_000_000n,
  });
  await saveEvents(sql, [DIRECT, { ...DIRECT, id: "0027603321019695103-0000000002", txHash: APP_TX, at: new Date("2026-12-25T00:23:39Z") }], {
    source: `events:${VAULT}`,
    position: "0027603321019695103-4294967295",
  });
  await saveRefusals(
    sql,
    [
      {
        txHash: REFUSED_TX,
        vault: VAULT,
        signer: "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF",
        byOwner: false,
        call: "withdraw_cash",
        result: "invokeHostFunctionTrapped",
        ledger: 6_426_965,
        at: new Date("2026-12-25T00:28:04Z"),
      },
    ],
    { source: "calls:GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF", position: "27603604487614464" },
  );

  // #when the vault's activity is read
  const activity = await readActivity(sql, VAULT);

  // #then the app's payout, registered just now, the refusal and the direct payout each show once, marked by who made them
  assert.deepEqual(
    activity.map(({ kind, madeOutsideApp }) => ({ kind, madeOutsideApp })),
    [
      { kind: "transfer", madeOutsideApp: false },
      { kind: "refusal", madeOutsideApp: true },
      { kind: "payout", madeOutsideApp: true },
    ],
  );
});

test("a payout the worker registered from the chain is a payment marked as made outside the app", async () => {
  // #given the direct payout registered as a transfer to follow, as the worker does
  const followed = "5".repeat(64);
  await saveEvents(sql, [], { source: `events:${VAULT}`, position: "0027603321019695103-4294967295" }, [
    {
      direction: "out",
      speed: "standard",
      sourceDomain: 27,
      destinationDomain: 3,
      sourceTx: followed,
      sourceValidUntil: DIRECT.at,
      vault: VAULT,
      recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
      invoice: null,
      amount: 3_080_149n,
      at: DIRECT.at,
    },
  ]);

  // #when the vault's activity is read
  const entry = (await readActivity(sql, VAULT)).find((item) => item.kind === "transfer" && item.transactions.burn.hash === followed);

  // #then it's a payment like the app's, with its receipt, marked as made outside the app
  assert.deepEqual(entry && { kind: entry.kind, madeOutsideApp: entry.madeOutsideApp, sent: "sent" in entry ? entry.sent : null }, {
    kind: "transfer",
    madeOutsideApp: true,
    sent: "3.080149",
  });
});
