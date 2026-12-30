import assert from "node:assert/strict";
import { test } from "node:test";
import { CIRCLE_FORWARD_HOOK, contractBytes, evmBytes, forwarderHook } from "@veltrin/chains/cctp";
import { STELLAR } from "@veltrin/chains/network";
import type { Finding } from "@veltrin/chains/stellar";
import type { Transfer } from "@veltrin/store/transfers";
import { concat, pad, toHex, type Address, type Hex } from "viem";
import { audit } from "./audit.ts";
import { SPLIT_BLOCKED } from "@veltrin/domain/transfer";
import { RuleBlocked, type Allocation, type Delivery, type Ports } from "./ports.ts";
import { emptied, ruleBlock } from "./stellar.ts";
import { ATTESTATION_DEADLINE_MS, EMPTIED_DEADLINE_MS, FORWARD_GRACE_MS, RULE_RETRY_MS, step, type Move, type Outcome } from "./step.ts";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const COLLECTION = "CARNUQQ5QCHQWAJY26NL3OB2RI7SGCZX6J437CAFSKYB6474JIQQMVPJ";
const PAYEE: Address = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";
const NONCE = pad("0x01");
const AMOUNT = 1_000_000n;
const ago = (ms: number) => new Date(NOW - ms);

interface Fields {
  direction: "in" | "out";
  recipient: Hex;
  hook: Hex;
  amount: bigint;
  fee: bigint;
  expires: bigint;
}

function encode(fields: Partial<Fields> = {}): Hex {
  const direction = fields.direction ?? "out";
  const isIncoming = direction === "in";
  const forwarder = contractBytes(STELLAR.forwarder);
  const word = (value: bigint) => toHex(value, { size: 32 });
  const uint32 = (value: number) => toHex(value, { size: 4 });
  return concat([
    uint32(1),
    uint32(isIncoming ? 6 : 27),
    uint32(isIncoming ? 27 : 6),
    NONCE,
    word(0n),
    word(0n),
    isIncoming ? forwarder : word(0n),
    uint32(1000),
    uint32(1000),
    uint32(1),
    word(0n),
    fields.recipient ?? (isIncoming ? forwarder : evmBytes(PAYEE)),
    word(fields.amount ?? AMOUNT),
    isIncoming ? word(0n) : contractBytes(VAULT),
    word(0n),
    word(fields.fee ?? 0n),
    word(fields.expires ?? 0n),
    fields.hook ?? (isIncoming ? forwarderHook(COLLECTION) : "0x"),
  ]);
}

const iris = (message: Hex, status = "complete") => ({ status, message, attestation: "0xaa" as Hex });

function transfer(changes: Partial<Transfer> = {}): Transfer {
  return {
    id: "t",
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: "burn",
    sourceValidUntil: ago(0),
    vault: VAULT,
    recipient: PAYEE,
    invoice: null,
    amount: AMOUNT,
    state: "SOURCE_SUBMITTING",
    nonce: NONCE,
    message: encode(),
    attestation: "0xaa",
    destinationTx: null,
    delivered: null,
    deliveredPosition: null,
    allocationTx: null,
    allocation: null,
    problem: null,
    failures: 0,
    stateSince: ago(0),
    createdAt: ago(0),
    madeOutsideApp: false,
    followedAt: null,
    ...changes,
  };
}

const incoming = (changes: Partial<Transfer> = {}) =>
  transfer({
    direction: "in",
    speed: "fast",
    sourceDomain: 6,
    destinationDomain: 27,
    recipient: COLLECTION,
    invoice: new Uint8Array(32),
    amount: null,
    message: encode({ direction: "in" }),
    ...changes,
  });

interface World {
  finding: Finding;
  delivered: boolean;
  deliveries: Record<string, Delivery>;
  messages: (ReturnType<typeof iris> & { destinationMintTxHash?: string; delayReason?: string })[];
  height: bigint;
  funded: boolean;
  allocation: Allocation | undefined;
  allocationFails: Error | null;
  relaysOutsideApp: number;
}

function worldWith(changes: Partial<World> = {}) {
  const world: World = {
    finding: "pending",
    delivered: false,
    deliveries: {},
    messages: [],
    height: 100n,
    funded: true,
    allocation: undefined,
    allocationFails: null,
    relaysOutsideApp: 0,
    ...changes,
  };
  const reattested: string[] = [];
  const minted: string[] = [];
  const ports: Ports = {
    chain: () => ({
      height: async () => world.height,
      lookUp: async () => world.finding,
      isDelivered: async () => world.delivered,
      async prepareMint(message) {
        minted.push(message);
        return { hash: "mint", send: async () => {} };
      },
      readDelivery: async (tx) => world.deliveries[tx],
    }),
    allocator: {
      hasFunds: async () => world.funded,
      async prepare() {
        if (world.allocationFails) throw world.allocationFails;
        return { hash: "allocation", send: async () => {} };
      },
      lookUp: async () => world.finding,
      read: async () => world.allocation,
      findByInvoice: async () => world.allocation,
    },
    messages: async () => world.messages,
    reattest: async (nonce) => void reattested.push(nonce),
    relaysOutsideApp: async () => world.relaysOutsideApp,
  };
  return { ports, reattested, minted };
}

const run = (subject: Transfer, world: Partial<World> = {}) => step(subject, worldWith(world).ports, NOW);
const isWaiting = (outcome: Outcome) => assert.ok("waitMs" in outcome, `expected to wait, got ${JSON.stringify(outcome)}`);
const movesTo = (outcome: Outcome, to: Move["to"]): Move => {
  assert.ok("to" in outcome, "expected a move");
  assert.equal(outcome.to, to);
  return outcome;
};

test("a burn is only called rejected once the chain proves it cannot land", async () => {
  isWaiting(await run(transfer(), { finding: "pending" }));
  movesTo(await run(transfer({ createdAt: ago(60_000) }), { finding: "pending" }), "SOURCE_UNKNOWN");
  movesTo(await run(transfer(), { finding: "expired" }), "SOURCE_REJECTED");
  movesTo(await run(transfer(), { finding: "failed" }), "SOURCE_REJECTED");
});

test("a burn older than the node's memory is resolved through Circle, never assumed lost", async () => {
  const forgotten = transfer({ state: "SOURCE_UNKNOWN" });
  isWaiting(await run(forgotten, { finding: "unknown" }));
  movesTo(await run(forgotten, { finding: "unknown", messages: [iris(encode())] }), "ATTESTATION_PENDING");
});

test("a missing or pending attestation leaves the money in transit", async () => {
  const waiting = transfer({ state: "ATTESTATION_PENDING", createdAt: ago(86_400_000) });
  isWaiting(await run(waiting));
  isWaiting(await run(waiting, { messages: [iris("0x", "pending_confirmations")] }));
});

test("a fast burn Circle slowed down says why while it waits", async () => {
  // #given a pending burn Circle holds back because its fast allowance ran out
  const waiting = transfer({ state: "ATTESTATION_PENDING" });
  const slowed = { ...iris("0x", "pending_confirmations"), delayReason: "insufficient_allowance_available" };

  // #when the worker polls for it
  const outcome = await run(waiting, { messages: [slowed] });

  // #then it keeps waiting, with the reason and the time to expect
  assert.match("waitMs" in outcome ? (outcome.problem ?? "") : "", /standard speed because Circle's fast allowance is used up for now\. .*about 20 minutes/);
});

test("a burn that differs from the recorded payment stops for a person", async () => {
  const waiting = transfer({ state: "ATTESTATION_PENDING" });
  const other: Address = "0x000000000000000000000000000000000000dEaD";
  for (const message of [encode({ recipient: evmBytes(other) }), encode({ amount: 5n }), encode({ direction: "in" })]) {
    movesTo(await run(waiting, { messages: [iris(message)] }), "ACTION_REQUIRED");
  }
  const toAnotherInvoice = encode({ direction: "in", hook: forwarderHook(VAULT) });
  movesTo(
    await run(incoming({ state: "ATTESTATION_PENDING" }), { messages: [iris(toAnotherInvoice)] }),
    "ACTION_REQUIRED",
  );
  movesTo(await run(waiting, { messages: [iris(encode())] }), "ATTESTED");
});

test("Circle's forwarder gets time to deliver before we do", async () => {
  const forwarded = { state: "ATTESTED", message: encode({ hook: CIRCLE_FORWARD_HOOK }) } as const;
  isWaiting(await run(transfer(forwarded)));
  const late = await run(transfer({ ...forwarded, createdAt: ago(FORWARD_GRACE_MS) }));
  movesTo(late, "DESTINATION_SUBMITTING");
  movesTo(await run(transfer({ state: "ATTESTED" })), "DESTINATION_SUBMITTING");
});

test("a payout made outside the app under 1 USDC isn't relayed at the worker's cost", async () => {
  // #given an attested payout of 0.000001 USDC signed straight to the vault, with no forwarding hook
  const dust = transfer({ state: "ATTESTED", madeOutsideApp: true, amount: 1n });

  // #when the worker comes to deliver it
  const outcome = await run(dust);

  // #then it leaves it to somebody else, says anyone can finish it, and looks again in five minutes
  assert.ok("waitMs" in outcome);
  assert.equal(outcome.waitMs, 300_000);
  assert.match(outcome.problem ?? "", /under the 1 USDC the worker relays itself/);
});

test("a vault's payouts made outside the app are relayed by the worker at most five times a day", async () => {
  // #given a vault whose direct payouts the worker already relayed five times today
  const sixth = transfer({ state: "ATTESTED", madeOutsideApp: true });

  // #when the worker comes to deliver the sixth
  const outcome = await run(sixth, { relaysOutsideApp: 5 });

  // #then it waits instead of paying gas again
  assert.ok("waitMs" in outcome);
  assert.match(outcome.problem ?? "", /already relayed 5 payouts/);
});

test("a payout the worker wouldn't relay is recorded as delivered once somebody else delivers it", async () => {
  // #given a 0.000001 USDC direct payout that Circle's forwarder minted late
  const dust = transfer({ state: "ATTESTED", madeOutsideApp: true, amount: 1n, message: encode({ amount: 1n }) });
  const world = { delivered: true, messages: [{ ...iris(encode({ amount: 1n })), destinationMintTxHash: "theirs" }], deliveries: { theirs: { tx: "theirs", recipient: PAYEE, amount: 1n } } };

  // #then the worker's next look confirms it
  movesTo(await run(dust, world), "DELIVERY_CONFIRMED");
});

test("a payout nobody delivers is looked at less and less often, so old dust costs little to follow", async () => {
  // #given one that has waited ten days
  const old = transfer({ state: "ATTESTED", madeOutsideApp: true, amount: 1n, createdAt: ago(864_000_000) });

  // #then the next look is six hours away
  const outcome = await run(old);
  assert.equal("waitMs" in outcome ? outcome.waitMs : null, 21_600_000);
});

test("a payout made outside the app within the limits is relayed like the app's own", async () => {
  // #given a 1 USDC direct payout and four relays today
  const fifth = transfer({ state: "ATTESTED", madeOutsideApp: true });

  // #when the worker comes to deliver it
  const outcome = await run(fifth, { relaysOutsideApp: 4 });

  // #then it relays it
  movesTo(outcome, "DESTINATION_SUBMITTING");
});

test("a message somebody else delivered is reconciled, not sent again", async () => {
  const { ports, minted } = worldWith({
    delivered: true,
    messages: [{ ...iris(encode()), destinationMintTxHash: "theirs" }],
    deliveries: { theirs: { tx: "theirs", recipient: PAYEE, amount: AMOUNT } },
  });
  for (const state of ["ATTESTED", "DESTINATION_SUBMITTING"] as const) {
    const move = movesTo(await step(transfer({ state, destinationTx: "ours" }), ports, NOW), "DELIVERY_CONFIRMED");
    assert.equal(move.patch?.destinationTx, "theirs");
  }
  assert.deepEqual(minted, []);
});

test("a used nonce without proof of the mint is not reported as delivered", async () => {
  isWaiting(await run(transfer({ state: "ATTESTED" }), { delivered: true }));
});

test("a delivery to the wrong address or of the wrong amount stops for a person", async () => {
  const landed = transfer({ state: "DESTINATION_SUBMITTING", destinationTx: "mint", message: encode({ fee: 100n }) });
  const deliver = (delivery: Partial<Delivery>) =>
    run(landed, {
      delivered: true,
      deliveries: { mint: { tx: "mint", recipient: PAYEE, amount: AMOUNT - 100n, ...delivery } },
    });
  movesTo(await deliver({}), "DELIVERY_CONFIRMED");
  movesTo(await deliver({ recipient: VAULT }), "ACTION_REQUIRED");
  movesTo(await deliver({ amount: AMOUNT }), "ACTION_REQUIRED");
});

test("a mint is retried only when the earlier one can no longer land", async () => {
  const known = transfer({ state: "DESTINATION_SUBMITTING", destinationTx: "mint" });
  isWaiting(await run(known, { finding: "pending" }));
  isWaiting(await run(known, { finding: "unknown" }));
  movesTo(await run(known, { finding: "expired" }), "ATTESTED");
  movesTo(await run(known, { finding: "failed" }), "ATTESTED");

  const blind = transfer({ state: "DESTINATION_SUBMITTING" });
  isWaiting(await run(blind));
  movesTo(await run({ ...blind, stateSince: ago(120_000) }), "ATTESTED");
});

test("an expired attestation is renewed for the same message", async () => {
  const expired = incoming({ state: "ATTESTED", message: encode({ direction: "in", expires: 99n }) });
  const asking = worldWith({ messages: [iris(expired.message as Hex)] });
  isWaiting(await step(expired, asking.ports, NOW));
  assert.deepEqual(asking.reattested, [NONCE]);
  assert.deepEqual(asking.minted, []);

  const fresh = encode({ direction: "in", expires: 500n });
  const renewed = worldWith({ messages: [iris(fresh)] });
  const move = movesTo(await step(expired, renewed.ports, NOW), "DESTINATION_SUBMITTING");
  assert.equal(move.patch?.message, fresh);
  assert.deepEqual(renewed.minted, [fresh]);
  assert.deepEqual(renewed.reattested, []);
});

test("an expired attestation Circle is signing again is waited for, not asked for twice", async () => {
  // #given an expired attestation, and Circle answering with the empty message it gives while it signs
  const expired = incoming({ state: "ATTESTED", message: encode({ direction: "in", expires: 99n }) });
  const signing = worldWith({ messages: [iris("0x", "pending_confirmations")] });

  // #when the worker comes to deliver it
  const outcome = await step(expired, signing.ports, NOW);

  // #then it waits and asks for nothing
  assert.deepEqual([outcome, signing.reattested], [{ waitMs: 15_000 }, []]);
});

test("an incoming payment finishes only when the rule has been applied", async () => {
  const landed = incoming({ state: "DELIVERY_CONFIRMED", destinationTx: "mint" });
  const allocation = { tx: "theirs", received: 10n, repaid: 5n, reserved: 2n, released: 3n };
  movesTo(await run(landed), "ALLOCATING");
  isWaiting(await run(landed, { funded: false }));

  const byOther = movesTo(await run(landed, { funded: false, allocation }), "RECONCILED");
  assert.equal(byOther.patch?.allocationTx, "theirs");
  assert.equal(byOther.detail?.allocatedBy, "somebody else");

  const ours = incoming({ state: "ALLOCATING", allocationTx: "ours" });
  movesTo(await run(ours, { finding: "confirmed", allocation }), "RECONCILED");
  movesTo(await run(ours, { finding: "failed" }), "DELIVERY_CONFIRMED");
});

test("an outgoing payment has nothing to allocate", async () => {
  movesTo(await run(transfer({ state: "DELIVERY_CONFIRMED" })), "RECONCILED");
});

test("the reconciler accepts a true record and names every false one", async () => {
  const finished = incoming({
    state: "RECONCILED",
    destinationTx: "mint",
    delivered: 10n,
    allocationTx: "split",
    allocation: { received: "10", repaid: "5", reserved: "2", released: "3" },
  });
  const onChain = {
    finding: "confirmed",
    delivered: true,
    deliveries: { mint: { tx: "mint", recipient: COLLECTION, amount: 10n } },
    allocation: { tx: "split", received: 10n, repaid: 5n, reserved: 2n, released: 3n },
  } as const;
  const check = (changes: Partial<World>) => audit(finished, worldWith({ ...onChain, ...changes }).ports);

  assert.deepEqual(await check({}), { id: "t", mismatches: [], forgotten: [] });
  assert.equal((await check({ finding: "failed" })).mismatches.length, 1);
  assert.equal((await check({ delivered: false })).mismatches.length, 1);
  assert.equal((await check({ deliveries: { mint: { tx: "mint", recipient: VAULT, amount: 9n } } })).mismatches.length, 2);
  assert.equal((await check({ allocation: { ...onChain.allocation, repaid: 4n } })).mismatches.length, 2);
  assert.deepEqual((await check({ finding: "unknown", deliveries: {}, allocation: undefined })).forgotten, [
    "burn",
    "mint",
    "split",
  ]);
});

test("an expired burn that Circle saw is followed, not marked as never sent", async () => {
  // #given the node can't find the burn and its time bound has passed
  // #when Circle still holds a message for it
  const outcome = await run(transfer(), { finding: "expired", messages: [iris(encode())] });
  // #then the transfer waits for the attestation instead of being rejected
  movesTo(outcome, "ATTESTATION_PENDING");
});

test("a confirmed burn that never gets a message stops for a person after the deadline", async () => {
  // #given a confirmed burn waiting on Circle
  const fresh = transfer({ state: "ATTESTATION_PENDING", stateSince: ago(ATTESTATION_DEADLINE_MS - 1_000) });
  const stale = transfer({ state: "ATTESTATION_PENDING", stateSince: ago(ATTESTATION_DEADLINE_MS + 1_000) });
  // #when Circle has no message for it
  // #then it keeps waiting until the deadline, then needs action
  isWaiting(await run(fresh));
  movesTo(await run(stale), "ACTION_REQUIRED");
});

test("a delivered payment the owner's rule blocks stays delivered however long that lasts, and says why", async () => {
  // #given income delivered two days ago to a vault whose rule is still paused
  const old = incoming({ state: "DELIVERY_CONFIRMED", destinationTx: "mint", stateSince: ago(172_800_000) });

  // #when the worker tries the split again
  const outcome = await run(old, { allocationFails: new RuleBlocked(SPLIT_BLOCKED.paused) });

  // #then it tries again in a minute and records the paused rule, instead of stopping
  assert.deepEqual(outcome, { waitMs: RULE_RETRY_MS, problem: SPLIT_BLOCKED.paused });
});

test("a split that fails for any other reason is retried like any failed step, never given up", async () => {
  // #given income delivered two days ago whose allocation the pool refuses
  const old = incoming({ state: "DELIVERY_CONFIRMED", destinationTx: "mint", stateSince: ago(172_800_000) });

  // #then the failure reaches the worker's own retry
  await assert.rejects(run(old, { allocationFails: new Error("HostError: Error(Contract, #1219)") }), /#1219/);
});

test("the vault's rule errors are told apart from any other failed simulation", () => {
  // #given what the RPC answers for a vault with no rule, a paused one, a pool's refusal and a missing address
  const answers = ["HostError: Error(Contract, #3)", "HostError: Error(Contract, #4)", "HostError: Error(Contract, #1219)", "HostError: Error(Storage, MissingValue)"];

  // #then only the first two are for the owner to fix
  assert.deepEqual(answers.map(ruleBlock), [SPLIT_BLOCKED.unset, SPLIT_BLOCKED.paused, undefined, undefined]);
});

test("income the owner took back with recover before its split is settled, all of it released to them", async () => {
  // #given a delivered payment whose address the owner has since emptied with recover
  const landed = incoming({ state: "DELIVERY_CONFIRMED", destinationTx: "mint" });
  const allocation = { tx: "recover", received: 10n, repaid: 0n, reserved: 0n, released: 10n, recovered: true } as const;

  // #when the worker looks for its split
  const move = movesTo(await run(landed, { funded: false, allocation }), "RECONCILED");

  // #then the record says the owner took it
  assert.deepEqual([move.detail?.allocatedBy, move.patch?.allocation], ["the owner, with recover", { received: "10", repaid: "0", reserved: "0", released: "10" }]);
});

test("delivered income that left its address with no event saying how stops for a person after a day, not never", async () => {
  // #given a delivered payment whose address has been empty for over a day
  const old = incoming({ state: "DELIVERY_CONFIRMED", destinationTx: "mint", stateSince: ago(EMPTIED_DEADLINE_MS + 1_000) });

  // #then the worker stops looking
  movesTo(await run(old, { funded: false }), "ACTION_REQUIRED");
});

test("only a USDC recover for this invoice counts as emptying its address", () => {
  // #given recovers of this invoice's USDC, another invoice's, and another asset
  const mine = new Uint8Array(32).fill(1);
  const usdc = emptied(["recovered", mine, STELLAR.usdc], { amount: 7n }, mine);
  const others = [emptied(["recovered", new Uint8Array(32), STELLAR.usdc], { amount: 7n }, mine), emptied(["recovered", mine, STELLAR.xlm], { amount: 7n }, mine)];

  // #then only the first moved the payment
  assert.deepEqual([usdc?.released, others], [7n, [undefined, undefined]]);
});
