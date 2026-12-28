import assert from "node:assert/strict";
import { test } from "node:test";
import { StrKey } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { COMET_START, meetsThreshold, poolAddress, POOL_SALT, RESERVES, startingBalances, STAKE_MARGIN_BPS, testTokenAddress, TEST_TOKENS, THRESHOLD } from "./blend-pool.ts";

const SCALAR = 10_000_000n;
const ADMIN = "GC2HCGOTM4FD7D5LSYGURQ73DTSWZGRKMEBCCLDM2MW7PKNDCCIT4HZM";
const FACTORY = "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS";
const whole = (units: bigint): bigint => units / SCALAR;
const product = ({ stake, pair }: { stake: bigint; pair: bigint }): bigint => whole(stake) ** 4n * whole(pair);

test("the comet starts with four stake tokens to each pair token, in whole tokens", () => {
  // #then stake is exactly four times pair and neither has a fraction
  assert.equal(COMET_START.stake, 4n * COMET_START.pair);
  assert.equal(COMET_START.pair % SCALAR, 0n);
});

test("the starting balances meet the threshold with the margin, and one pair token fewer doesn't", () => {
  // #given the default margin's balances
  const needed = (THRESHOLD * (10_000n + STAKE_MARGIN_BPS)) / 10_000n;
  const fewer = { stake: COMET_START.stake - 4n * SCALAR, pair: COMET_START.pair - SCALAR };

  // #then they clear 10^25 x 1.05, and the next smaller 4:1 pair falls short of it
  assert.equal(product(COMET_START) >= needed, true);
  assert.equal(product(fewer) < needed, true);
});

test("the default balances are 133,248 stake and 33,312 pair tokens", () => {
  // #then the figures the docs quote are the ones the deploy uses
  assert.deepEqual([whole(COMET_START.stake), whole(COMET_START.pair)], [133_248n, 33_312n]);
});

test("with no margin the balances are the threshold's own minimum", () => {
  // #given no margin
  const bare = startingBalances(0n);

  // #then they meet the threshold and the next smaller 4:1 pair doesn't
  assert.equal(meetsThreshold(bare), true);
  assert.equal(meetsThreshold({ stake: bare.stake - 4n * SCALAR, pair: bare.pair - SCALAR }), false);
});

test("the threshold floors each balance to whole tokens, as Blend's status.rs does", () => {
  // #given 100,000 of each, exactly 10^25, and the same less one stroop of the pair token
  const exact = { stake: 100_000n * SCALAR, pair: 100_000n * SCALAR };

  // #then the exact holding meets it, and losing a fraction of a token drops a whole one and fails
  assert.equal(meetsThreshold(exact), true);
  assert.equal(meetsThreshold({ ...exact, pair: exact.pair - 1n }), false);
});

test("a negative margin is refused", () => {
  assert.throws(() => startingBalances(-1n), /can't be negative/);
});

test("the test tokens' codes can't pass for BLND or USDC", () => {
  // #then neither code contains either name
  for (const { code } of Object.values(TEST_TOKENS)) assert.equal(/BLND|USDC|BLEND/i.test(code), false);
});

test("a test token's address is its Stellar asset contract, and differs by code and issuer", () => {
  // #when the two test tokens are worked out for one issuer and for another
  const stake = testTokenAddress(TEST_TOKENS.stake.code, ADMIN);
  const pair = testTokenAddress(TEST_TOKENS.pair.code, ADMIN);
  const otherIssuer = testTokenAddress(TEST_TOKENS.stake.code, "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF");

  // #then each is a contract address and no two match
  assert.equal(StrKey.isValidContract(stake), true);
  assert.equal(new Set([stake, pair, otherIssuer]).size, 3);
});

test("the pool's address depends on the factory, the admin and the salt", () => {
  // #given the pool admin and Veltrin's salt
  // #when the address is worked out twice, and for another admin, salt and factory
  const address = poolAddress(FACTORY, ADMIN);
  const otherAdmin = poolAddress(FACTORY, "GBVANORRH4XX5RSMA4MWWU2MXHGJFTCSBZZQRQSDF4HVBT4D6EKMM2MF");
  const otherSalt = poolAddress(FACTORY, ADMIN, new Uint8Array(32));
  const otherFactory = poolAddress("CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW", ADMIN);

  // #then it's stable, a contract address, and changes with each input
  assert.equal(poolAddress(FACTORY, ADMIN, POOL_SALT), address);
  assert.equal(StrKey.isValidContract(address), true);
  assert.equal(new Set([address, otherAdmin, otherSalt, otherFactory]).size, 4);
});

test("an admin that isn't an address is refused before anything is derived", () => {
  assert.throws(() => poolAddress(FACTORY, "not an address"), /isn't a Stellar address/);
});

test("the reserves are Circle USDC and XLM, at the indexes the vaults' pool uses today", () => {
  // #given the planned reserves
  // #then Circle USDC is 0, XLM is 1, both enabled with seven decimals and factors under one
  assert.deepEqual(
    RESERVES.map(({ asset, config }) => [asset, config.index, config.decimals, config.enabled]),
    [
      [STELLAR.usdc, 0, 7, true],
      [STELLAR.xlm, 1, 7, true],
    ],
  );
  assert.equal(RESERVES.every(({ config }) => config.c_factor < 10_000_000 && config.l_factor < 10_000_000), true);
});
