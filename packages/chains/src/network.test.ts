import assert from "node:assert/strict";
import { test } from "node:test";
import { BLEND_POOL, BLEND_POOLS, blendPool, ORACLE_AGGREGATOR } from "./network.ts";

test("new vaults go on a listed pool that isn't retired", () => {
  // #given the pool new vaults are deployed on
  // #when it is looked up in the list of Veltrin's pools
  const pool = blendPool(BLEND_POOL);

  // #then it is listed and still lends
  assert.equal(pool?.retired, false);
});

test("each pool is listed once, and every pool's prices are compared with at least one feed", () => {
  // #given every pool a Veltrin vault has been deployed on
  const addresses = BLEND_POOLS.map(({ address }) => address);

  // #then no address repeats, and each pool needs no more second opinions than it has feeds for
  assert.equal(new Set(addresses).size, addresses.length);
  for (const { secondOpinions, collateralNeeds } of BLEND_POOLS) {
    assert.equal(collateralNeeds >= 1 && collateralNeeds <= secondOpinions.length, true);
  }
});

test("a pool priced by Blend's aggregator over Reflector compares with RedStone alone", () => {
  // #given the aggregator Veltrin's v2.1 pool is to read
  // #then Reflector, which it reads, is no second opinion, and RedStone is the one credit needs
  assert.deepEqual(ORACLE_AGGREGATOR, { secondOpinions: ["RedStone"], collateralNeeds: 1 });
});

test("new vaults go on Veltrin's own v2.1 pool, priced by the aggregator", () => {
  // #given the pool new vaults are deployed on
  const pool = blendPool(BLEND_POOL);

  // #then it's the v2.1 deployment, and its one second opinion is RedStone
  assert.deepEqual([pool?.version, pool?.secondOpinions, pool?.collateralNeeds], ["v2.1", ["RedStone"], 1]);
});

test("the v2 pool CAPBMXIQ is still listed, retired, so its vaults can repay and withdraw", () => {
  // #given the Blend v2 pool the earlier vaults use
  const pool = blendPool("CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW");

  // #then it's listed as v2 and retired, with its own two feeds kept
  assert.deepEqual([pool?.version, pool?.retired, pool?.secondOpinions], ["v2", true, ["Reflector", "RedStone"]]);
});
