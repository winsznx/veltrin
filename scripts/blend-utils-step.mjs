/**
 * Runs one step of Blend's own deploy tooling, blend-utils, unchanged: `scripts/blend-v21.ts` and
 * `scripts/blend-official.ts` call it once per step that blend-utils covers. It only adds a log of
 * every transaction blend-utils sends, since blend-utils prints no hash when a send succeeds.
 *
 *   BLEND_UTILS     a blend-utils checkout at b05242df30b6b6caf9d317646f754541824a5a8b, built with its own tsc
 *   BLEND_STEP_LOG  the file each sent transaction's hash is appended to, one JSON line each
 *   RPC_URL, NETWORK_PASSPHRASE, FRIENDBOT_URL, ADMIN   as blend-utils' env_config.ts reads them
 *
 *   node scripts/blend-utils-step.mjs <book> deploy-blend '{"stake":"C…","comet":"C…","pair":"C…"}'
 *   node scripts/blend-utils-step.mjs <book> setup-pool '{"admin":"G…","name":"Veltrin","salt":"<hex>",…}'
 *   node scripts/blend-utils-step.mjs <book> setup-reserve '{"pool":"C…","asset":"C…","metadata":{…}}'
 *   node scripts/blend-utils-step.mjs <book> script v2/user-scripts/fund-backstop.js <user> <pool> <amount>
 */
import { appendFileSync } from "node:fs";
import path from "node:path";

const [book, step, ...rest] = process.argv.slice(2);
const root = process.env.BLEND_UTILS;
const log = process.env.BLEND_STEP_LOG;
if (!book || !step || !root || !log) throw new Error("usage: BLEND_UTILS=… BLEND_STEP_LOG=… blend-utils-step.mjs <book> <step> …");

// blend-utils picks its address book from argv[2], so the step's own arguments follow it.
process.argv = [process.argv[0], path.join(root, "lib", "step"), book, ...(step === "script" ? rest.slice(1) : [])];
const lib = (file) => import(path.join(root, "lib", file));

const { config } = await lib("utils/env_config.js");
const send = config.rpc.sendTransaction.bind(config.rpc);
config.rpc.sendTransaction = async (transaction) => {
  const response = await send(transaction);
  appendFileSync(log, `${JSON.stringify({ step, hash: response.hash, status: response.status })}\n`);
  return response;
};

const txParams = async () => ({
  account: await config.rpc.getAccount(config.admin.publicKey()),
  txBuilderOptions: { fee: "10000", timebounds: { minTime: 0, maxTime: 0 }, networkPassphrase: config.passphrase },
  signerFunction: async (xdr) => (await lib("utils/tx.js")).signWithKeypair(xdr, config.passphrase, config.admin),
});
const parsed = () => JSON.parse(rest[0] ?? "{}", (key, value) => (typeof value === "string" && /^\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value));

if (step === "deploy-blend") {
  const { stake, comet, pair } = parsed();
  const { deployBlend } = await lib("v2/deploy/blend.js");
  await deployBlend(stake, comet, pair, [], true, await txParams());
} else if (step === "setup-pool") {
  const args = parsed();
  const { setupPool } = await lib("v2/pool/pool-setup.js");
  await setupPool({ ...args, salt: Buffer.from(args.salt, "hex") }, await txParams());
} else if (step === "setup-reserve") {
  const { pool, asset, metadata } = parsed();
  const { setupReserve } = await lib("v2/pool/reserve-setup.js");
  await setupReserve(pool, { asset, metadata }, await txParams());
} else if (step === "script") {
  await lib(rest[0]);
} else {
  throw new Error(`no step called ${step}`);
}
