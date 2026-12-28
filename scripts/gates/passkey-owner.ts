/**
 * Proves a passkey smart account can own and run a Veltrin vault, in Chrome, on testnet.
 *
 * Stellar's smart-account-kit, in a page served on localhost, creates an OpenZeppelin smart account
 * whose one signer is a passkey held by Chrome's WebAuthn authenticator. That account deploys its own
 * vault, deposits XLM as collateral, adds USDC as cash and pays 1 USDC to Base Sepolia through Circle's
 * forwarder, each signed with the passkey. It then adds a second rule, scoped to the account itself,
 * whose one signer is an Ed25519 recovery key, and that key alone changes the account. A throwaway key
 * made for the run pays every fee, so no relayer is involved. The gate reads every result back from
 * the chain and Circle rather than trusting the page, and the passkey's signature counter shows which
 * steps it signed. The gate and the page reach the chain through one relay that retries the network,
 * asks a second node before believing an account is missing, and logs each retry in the record.
 * At the end the recovery key, which may change the account, gives itself a rule over every call and
 * returns what the account and its vault hold to the project's owner account, and the fee key merges
 * back. Until then the run's keys sit in a git-ignored file under internal/, for the sweep.
 *
 *   pnpm gate scripts/gates/passkey-owner.ts
 */
import type { IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import { Contract, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { chromium, type CDPSession } from "playwright-core";
import { createServer } from "vite";
import { keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { vaultOf } from "@veltrin/chains/addresses";
import { base, baseUsdcBalance } from "@veltrin/chains/base";
import { forwardFee, isAttested, RateLimited, waitForMessage } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, ED25519_VERIFIER, STELLAR, VAULT_WASM, WEBAUTHN_VERIFIER } from "@veltrin/chains/network";
import { deployVaultOperation, ownerCall, type OwnerAction } from "@veltrin/chains/owner";
import { arg, contractWasm, invoke, read, server, submit, type Call } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { payoutArg, poolPosition, toCctpUnits, toStellarUnits, vaultRead } from "@veltrin/chains/vault";
import type { PasskeySetup, Submitted } from "./passkey/gate-api.ts";
import { record } from "./lib/evidence.ts";
import { accountExists, feePayer, recoverHeld, retried } from "./lib/policy-run.ts";
import { keepRunKeys } from "./lib/run-keys.ts";
import { authSigners } from "./lib/smart-account.ts";
import { isTransient, retrying, routeThrough, steadyRelay, type JsonRpcRequest, type NetworkEvent } from "./lib/steady.ts";
import { RUN } from "./lib/vault.ts";

/** stellar-accounts v0.8.0, the account build smart-account-kit 0.11.1 deploys new wallets on. */
const ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FEE_KEY_XLM = "50";
const COLLATERAL = 20_0000000n;
const ACCOUNT_XLM = 25_0000000n;
/** One USDC in Stellar's seven decimals: the payout, and the cash added for it. */
const PAYMENT = 1_0000000n;
const STANDARD_FINALITY = 2000;
const CIRCLE_TIMEOUT_MS = 15 * 60_000;
/** A second public testnet node, asked when SDF's says an account that exists doesn't. */
const FALLBACK_RPC = "https://rpc.ankr.com/stellar_testnet_soroban";
const PAGE_PORT = 5179;
const PAGE_RPC = `http://localhost:${PAGE_PORT}/rpc`;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const payee = privateKeyToAccount(keccak256(requireEnv("BASE_SECRET") as Hex)).address;
const feeKey = Keypair.random();
const recoveryKey = Keypair.random();
const runKeys = keepRunKeys("scripts/gates/passkey-owner.ts", owner.publicKey(), feeKey, { recoveryKey });
const fees = feePayer(owner, feeKey);
/** Set once the recovery key has its rule, from which point it can empty the account and the vault without the passkey. */
let held: { wallet: string; vault: string; rule: number } | undefined;

const network: NetworkEvent[] = [];
const log = (event: Omit<NetworkEvent, "at">): void => {
  network.push({ at: new Date().toISOString(), ...event });
  console.error(`network ${event.kind}, ${event.call}: ${event.detail}`);
};
const relay = steadyRelay({ primary: STELLAR.rpcUrl, fallback: FALLBACK_RPC, passphrase: STELLAR.passphrase, log });
routeThrough(server, relay);

const operationXdr = ({ contract, method, args = [] }: Call): string => new Contract(contract).call(method, ...args).toXDR("base64");

async function fundFeeKey(): Promise<string> {
  const source = await server.getAccount(owner.publicKey());
  const transaction = new TransactionBuilder(source, { fee: "1000", networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.createAccount({ destination: feeKey.publicKey(), startingBalance: FEE_KEY_XLM }))
    .setTimeout(60)
    .build();
  transaction.sign(owner);
  const receipt = await submit(transaction);
  assert(receipt.status === "SUCCESS", `funding the fee key failed in ${receipt.hash}`);
  return receipt.hash;
}

async function send(asset: string, to: string, amount: bigint): Promise<string> {
  const receipt = await invoke(owner, { contract: asset, method: "transfer", args: [arg.address(owner.publicKey()), arg.address(to), arg.i128(amount)] });
  assert(receipt.status === "SUCCESS", `sending ${amount} of ${asset} to ${to} failed in ${receipt.hash}`);
  return receipt.hash;
}

/** How many signatures Chrome's authenticator has made with the passkey so far. */
async function passkeySignatures(cdp: CDPSession, authenticatorId: string): Promise<number> {
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  assert(credentials.length === 1, `the authenticator holds ${credentials.length} passkeys, expected 1`);
  return credentials[0]!.signCount;
}

/** Circle's timeouts, dropped connections, rate limits and 5xx answers. A quote Circle doesn't give isn't retried. */
const circleTransient = (error: unknown): boolean =>
  isTransient(error) || error instanceof RateLimited || (error instanceof Error && /^Iris answered 5\d\d/.test(error.message));
const patiently = <T>(call: string, ask: () => Promise<T>): Promise<T> => retrying(call, ask, circleTransient, { log });

/** A read a node answers from a stale view, such as a contract it hasn't seen deployed yet, is asked again. A read that keeps failing still stops the run. */
async function reread<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (attempt >= 4) throw error;
      log({ kind: "retry", call: "chain read", detail: `${error instanceof Error ? error.message.split("\n")[0] : String(error)}; attempt ${attempt} of 4, a node may not have caught up` });
      await sleep(2_000 * attempt);
    }
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function step(cdp: CDPSession, authenticatorId: string, label: string, run: () => Promise<Submitted>) {
  const before = await passkeySignatures(cdp, authenticatorId);
  const { hash } = await run();
  const passkeySigned = (await passkeySignatures(cdp, authenticatorId)) - before;
  console.error(`${label}: ${hash}, passkey signatures ${passkeySigned}`);
  return { hash, passkeySignatures: passkeySigned };
}

const vite = await createServer({
  root: fileURLToPath(new URL("./passkey/", import.meta.url)),
  configFile: false,
  logLevel: "warn",
  server: { host: "localhost", port: PAGE_PORT, strictPort: true, fs: { allow: [fileURLToPath(new URL("../../", import.meta.url))] } },
  plugins: [
    {
      name: "steady-rpc",
      configureServer(dev) {
        dev.middlewares.use("/rpc", (request, response) => {
          void readBody(request)
            .then((body) => relay(JSON.parse(body) as JsonRpcRequest))
            .then(
              (answer) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer)),
              (error: unknown) => response.writeHead(502).end(error instanceof Error ? error.message : String(error)),
            );
        });
      },
    },
  ],
});
await vite.listen();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage();
  page.on("console", (message) => console.error(`page: ${message.text()}`));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto(`http://localhost:${PAGE_PORT}/`);
  await page.waitForFunction(() => window.passkeyGate !== undefined, undefined, { timeout: 120_000 });

  const fundedFeeKey = await fundFeeKey();
  const setup: PasskeySetup = {
    rpcUrl: PAGE_RPC,
    networkPassphrase: STELLAR.passphrase,
    accountWasmHash: ACCOUNT_WASM,
    webauthnVerifier: WEBAUTHN_VERIFIER,
    ed25519Verifier: ED25519_VERIFIER,
    feeSecret: feeKey.secret(),
  };
  const created = await page.evaluate((given) => window.passkeyGate.create(given), setup);
  const wallet = created.contractId;
  assert((await reread(() => contractWasm(wallet))) === ACCOUNT_WASM, `${wallet} doesn't run stellar-accounts v0.8.0`);
  const afterCreate = await passkeySignatures(cdp, authenticatorId);
  console.error(`smart account ${wallet} in ${created.hash}`);

  const funding = { xlm: await send(STELLAR.xlm, wallet, ACCOUNT_XLM), usdc: await send(STELLAR.usdc, wallet, PAYMENT) };
  const vault = vaultOf(wallet);
  const passkeyCall = (call: Call) => () => page.evaluate(([operation, contract, method]) => window.passkeyGate.sign(operation, contract, method), [operationXdr(call), call.contract, call.method] as const);
  const ownerStep = (action: OwnerAction) => passkeyCall(ownerCall(wallet, vault, action));

  const deploy = await step(cdp, authenticatorId, "deploy the vault", () =>
    page.evaluate(([operation, contract]) => window.passkeyGate.sign(operation, contract, "deploy"), [deployVaultOperation(wallet).toXDR("base64"), vault] as const),
  );
  assert((await reread(() => contractWasm(vault))) === VAULT_WASM, `${vault} doesn't run this tree's vault code`);
  const config = await reread(() => vaultRead<{ owner: string; pool: string }>(owner, vault, "config"));
  assert(config.owner === wallet, `the vault's owner is ${config.owner}, not the smart account`);

  const deposit = await step(cdp, authenticatorId, "deposit XLM", ownerStep({ kind: "deposit", asset: STELLAR.xlm, amount: COLLATERAL }));
  const position = await reread(() => poolPosition(owner, config.pool, vault));
  const addCash = await step(cdp, authenticatorId, "add cash", ownerStep({ kind: "add_cash", amount: PAYMENT }));
  const cashBefore = await reread(() => vaultRead<bigint>(owner, vault, "cash"));
  assert(cashBefore === PAYMENT, `the vault holds ${cashBefore} cash, expected ${PAYMENT}`);

  const maxFee = await patiently("Circle forwarding fee", () => forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, STANDARD_FINALITY));
  const heldBefore = await reread(() => baseUsdcBalance(payee));
  const payout = payoutArg({ amount: PAYMENT, maxFee: toStellarUnits(maxFee), domain: BASE_SEPOLIA.domain, recipient: payee, forward: true });
  const pay = await step(cdp, authenticatorId, "pay 1 USDC to Base Sepolia", passkeyCall({ contract: vault, method: "pay_out", args: [payout] }));
  const cashAfter = await reread(() => vaultRead<bigint>(owner, vault, "cash"));
  await patiently("Circle attestation", () => waitForMessage(STELLAR.domain, pay.hash, CIRCLE_TIMEOUT_MS, isAttested));
  const delivered = await patiently("Circle delivery", () => waitForMessage(STELLAR.domain, pay.hash, CIRCLE_TIMEOUT_MS, (message) => Boolean(message.forwardTxHash)));
  const mint = await base.waitForTransactionReceipt({ hash: delivered.forwardTxHash as Hex });
  assert(mint.status === "success", `the mint ${mint.transactionHash} failed`);
  const received = (await reread(() => baseUsdcBalance(payee))) - heldBefore;

  const recoveryPublicKey = Buffer.from(recoveryKey.rawPublicKey()).toString("hex");
  let ruleId = -1;
  const addSigner = await step(cdp, authenticatorId, "add the recovery signer", async () => {
    const added = await page.evaluate((publicKey) => window.passkeyGate.addRecoverySigner(publicKey), recoveryPublicKey);
    ruleId = added.ruleId;
    held = { wallet, vault, rule: ruleId };
    runKeys.holds({ wallet, vault, signer: "recoveryKey", rule: ruleId, escalate: true });
    return added;
  });
  const used = await step(cdp, authenticatorId, "the recovery key renames its rule", () =>
    page.evaluate(([ruleId, secret]) => window.passkeyGate.useRecoverySigner(ruleId, secret), [ruleId, recoveryKey.secret()] as const),
  );
  const rule = await reread(() => read<{ name: string; signers: unknown[] }>(owner.publicKey(), { contract: wallet, method: "get_context_rule", args: [arg.u32(ruleId)] }));
  const recoverySigners = await reread(() => authSigners(used.hash, wallet));
  assert(used.passkeySignatures === 0, `the passkey signed the recovery change ${used.passkeySignatures} times`);
  assert(
    recoverySigners.length === 1 && recoverySigners[0]!.verifier === ED25519_VERIFIER && recoverySigners[0]!.key === recoveryPublicKey,
    `the recovery change was signed by ${JSON.stringify(recoverySigners)}, not the recovery key alone`,
  );
  assert(rule.name === "Recovery, used once", `the recovery rule is named ${rule.name}`);

  await record(
    `passkey-owner-${RUN}`,
    {
      meaning:
        "A passkey smart account, made with Stellar's smart-account-kit in Chrome, deployed and owns a Veltrin vault and signed its deposit, its cash and a payment to Base with the passkey. A second rule's Ed25519 recovery key then changed the account without the passkey. The passkey was held by Chrome's WebAuthn authenticator in a headless browser, driven by the gate, not by a person's device.",
      kit: { package: "smart-account-kit", version: "0.11.1", accountWasm: ACCOUNT_WASM, webauthnVerifier: WEBAUTHN_VERIFIER, ed25519Verifier: ED25519_VERIFIER },
      browser: "Google Chrome, headless, with a CTAP2 platform authenticator added through Chrome's WebAuthn DevTools domain",
      fees: { payer: feeKey.publicKey(), funded: fundedFeeKey, note: "A throwaway key made for this run paid every fee. No relayer was used." },
      smartAccount: { address: wallet, deployed: created.hash, credentialId: created.credentialId, passkeySignaturesToCreate: afterCreate },
      funding: { from: owner.publicKey(), xlm: funding.xlm, usdc: funding.usdc },
      vault: { address: vault, owner: config.owner, deploy },
      deposit: { ...deposit, asset: "XLM", amount: COLLATERAL, collateralAfter: position },
      addCash: { ...addCash, amount: PAYMENT, cashAfter: cashBefore },
      payment: {
        ...pay,
        destination: "Base Sepolia",
        recipient: payee,
        sent: toCctpUnits(PAYMENT),
        maxFee,
        cashAfter,
        attested: true,
        mint: { hash: mint.transactionHash, block: mint.blockNumber, by: "Circle's forwarder" },
        received,
      },
      recovery: {
        signer: { kind: "Ed25519, through the kit's Ed25519 verifier", publicKey: recoveryPublicKey },
        added: { ...addSigner, ruleId, rule: "CallContract on the smart account itself", signedBy: "the passkey" },
        used: { ...used, change: "renamed its own rule to \"Recovery, used once\"", signedBy: "the recovery key alone", signers: recoverySigners },
      },
      network: {
        primary: STELLAR.rpcUrl,
        fallback: FALLBACK_RPC,
        note: "Every retry and fallback the run needed. Only network failures were retried; a contract error would have stopped the run.",
        events: network,
      },
      unit: "XLM and USDC in Stellar's seven decimals, except payment amounts in CCTP's six",
    },
    "passkeys",
  );
} finally {
  await browser.close();
  await vite.close();
  const recovery = { verifier: ED25519_VERIFIER, key: recoveryKey };
  const left = held;
  const unwound = left
    ? await retried("emptying the account and the vault with the recovery key", () => recoverHeld(owner, fees, recovery, left.rule, left)).then(
        (done) => (console.error(`returned: ${JSON.stringify(done, (_, value: unknown) => (typeof value === "bigint" ? value.toString() : value))}`), true),
        (failed: unknown) => (console.error(`emptying failed: ${failed instanceof Error ? failed.message : String(failed)}`), false),
      )
    : (console.error("the recovery key was never added, so what the passkey holds stays with it"), false);
  const merged = !(await accountExists(feeKey.publicKey()))
    ? true
    : await retried("merging the fee key back", () => fees.merge()).then(
        (hash) => (console.error(`fee key merged back in ${hash}`), true),
        (failed: unknown) => (console.error(`merging the fee key back failed: ${failed instanceof Error ? failed.message : String(failed)}`), false),
      );
  if (unwound && merged) runKeys.release();
  else console.error(`the run's keys stay in ${runKeys.path} until \`pnpm gate scripts/sweep-gate-keys.ts\` returns what they hold`);
}

