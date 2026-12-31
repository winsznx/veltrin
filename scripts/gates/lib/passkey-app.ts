/**
 * What a gate needs to use the deployed app as someone with a passkey does: a Chrome window with an
 * authenticator of its own, the steps /start takes to make an account and its vault, and a check of
 * every transaction the app relayed. The recovery key /start makes is kept for the gate's cleanup.
 */
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { Browser, BrowserContextOptions, CDPSession, Locator, Page } from "playwright-core";
import { parseUnits } from "viem";
import type { ContextRule } from "@veltrin/chains/account-rules";
import { vaultOf } from "@veltrin/chains/addresses";
import { SMART_ACCOUNT_WASM, STELLAR, VAULT_WASM, WEBAUTHN_VERIFIER } from "@veltrin/chains/network";
import { contractWasm } from "@veltrin/chains/stellar";
import { assert, sleep } from "@veltrin/chains/util";
import { balanceOf, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { feeSourceOf, LIVE_API, liveApi } from "./live-api.ts";
import { retried } from "./policy-run.ts";
import type { RunKeys } from "./run-keys.ts";
import { authSigners, type AuthSigner } from "./smart-account.ts";

export const APP = process.env.VELTRIN_APP || "https://veltrin.xyz";
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const SIGNED_MS = 2 * MINUTE;
export const CIRCLE_MS = 30 * MINUTE;
const STARTER_MS = 3 * MINUTE;
/** The app is a few hundred kilobytes, which a slow connection can take a minute over. */
export const LOAD_MS = 2 * MINUTE;

export interface StatusView {
  feePayer: { account: string; balanceXlm: string; starter?: { perAccountXlm: string; perDayXlm: string; floorXlm: string } } | null;
  demoPayer: { available: boolean; leftToday: string };
}
export interface StarterView {
  amount: string;
  sent: { tx: string; bookedAt: string; landed: boolean; ledger: number | null } | null;
  blocked: string | null;
}
export interface ChainTransaction {
  chain: string;
  hash: string;
  url: string;
}
export interface ReceiptView {
  id: string;
  state: string;
  funds: "unconfirmed" | "not_sent" | "in_transit" | "delivered" | "needs_attention";
  problem: string | null;
  sent: string | null;
  delivered: string | null;
  fee: string | null;
  transactions: { burn: ChainTransaction; mint: ChainTransaction | null; allocation: ChainTransaction | null };
  allocation: { received: string; repaid: string; reserved: string; released: string } | null;
}
export interface InvoiceView {
  id: string;
  status: string;
  collection: string;
  payments: { transfer: string; state: string }[];
}
export interface Relayed {
  path: string;
  hash: string;
  status: string;
  ledger: number | null;
}

/** What a run holds once the recovery key has its rule, from which point that key can empty the account and the vault without the passkey. */
export interface HeldAccount {
  wallet: string;
  vault: string;
  rule: number;
  recovery: Keypair;
}

export const linkedHash = (href: string | null): string => {
  const match = /\/tx\/([0-9a-f]{64})/.exec(href ?? "");
  assert(match?.[1] !== undefined, `${href} doesn't link a transaction`);
  return match[1];
};

export async function until<T>(what: string, timeoutMs: number, look: () => Promise<T | null>, everyMs = 10 * SECOND): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await look();
    if (found !== null) return found;
    if (Date.now() > deadline) throw new Error(`${what} didn't happen within ${Math.round(timeoutMs / MINUTE)} minutes`);
    await sleep(everyMs);
  }
}

/** How many signatures Chrome's authenticator has made with the passkey so far, none before the passkey exists. */
export async function passkeySignatures(cdp: CDPSession, authenticatorId: string): Promise<number> {
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  assert(credentials.length <= 1, `the authenticator holds ${credentials.length} passkeys, expected 1`);
  return credentials[0]?.signCount ?? 0;
}

export const enabledButton = (scope: Page | Locator, name: string | RegExp): Locator => scope.getByRole("button", { name }).and(scope.locator(":not([disabled])"));

export async function signWithPasskey(page: Page): Promise<void> {
  const button = enabledButton(page, "Sign with passkey");
  await button.waitFor({ timeout: SIGNED_MS });
  await button.click();
}

/** Every relayed transaction must have landed, been paid by Veltrin's fee account and, for the owner's calls, been signed by the passkey alone. */
export async function checkRelayed(hash: string, wallet: string, feeAccount: string, signedBy: "passkey" | "none"): Promise<AuthSigner[]> {
  const payer = await retried("reading who paid the fee", () => feeSourceOf(hash));
  assert(payer === feeAccount, `${hash} was paid by ${payer}, not Veltrin's fee account ${feeAccount}`);
  if (signedBy === "none") return [];
  const signers = await retried("reading who signed", () => authSigners(hash, wallet));
  assert(signers.length === 1 && signers[0]!.verifier === WEBAUTHN_VERIFIER, `${hash} was signed by ${JSON.stringify(signers)}, not the passkey alone`);
  return signers;
}

export async function receiptOf(transfer: string, done: (receipt: ReceiptView) => boolean): Promise<ReceiptView> {
  return until(`transfer ${transfer}`, CIRCLE_MS, async () => {
    const receipt = await liveApi<ReceiptView>("GET", `/receipts/${transfer}`);
    assert(receipt.funds !== "not_sent" && receipt.funds !== "needs_attention", `transfer ${transfer} is ${receipt.state}: ${receipt.problem ?? "no problem given"}`);
    return done(receipt) ? receipt : null;
  });
}

/** A browser window with a passkey authenticator of its own, as a separate device has. */
export interface Device {
  page: Page;
  cdp: CDPSession;
  authenticatorId: string;
}

export async function openDevice(browser: Browser, relayed: Relayed[], options: BrowserContextOptions = { viewport: { width: 1440, height: 900 } }): Promise<Device> {
  const context = await browser.newContext(options);
  context.setDefaultNavigationTimeout(LOAD_MS);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(`page error: ${error.message}`));
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (response.request().method() !== "POST" || !response.url().startsWith(LIVE_API) || (path !== "/relay" && path !== "/transactions")) return;
    void response.json().then(
      (body: { success?: boolean; data?: { hash?: string; status?: string; ledger?: number }; hash?: string; status?: string; ledger?: number }) => {
        const answer = body.data ?? body;
        if (answer.hash) relayed.push({ path, hash: answer.hash, status: answer.status ?? "", ledger: answer.ledger ?? null });
        else console.error(`${path} answered ${response.status()} with no hash: ${JSON.stringify(body).slice(0, 300)}`);
      },
      (error: unknown) => console.error(`${path} answered ${response.status()} with no JSON: ${error instanceof Error ? error.message : String(error)}`),
    );
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { page, cdp, authenticatorId };
}

/** Runs one step the passkey signs and finds the one transaction it relayed. */
export async function signedStep<T>(on: Device, relayed: Relayed[], label: string, run: () => Promise<T>): Promise<{ result: T; hash: string; passkeySignatures: number }> {
  const before = relayed.length;
  const signaturesBefore = await passkeySignatures(on.cdp, on.authenticatorId);
  const result = await run();
  const fresh = await until(`${label}'s relayed transaction`, SIGNED_MS, async () => (relayed.length > before ? relayed.slice(before) : null), SECOND);
  assert(fresh.length === 1, `${label} relayed ${fresh.length} transactions, expected 1: ${JSON.stringify(fresh)}`);
  const passkeySigned = (await passkeySignatures(on.cdp, on.authenticatorId)) - signaturesBefore;
  console.error(`${label}: ${fresh[0]!.hash}, passkey signatures ${passkeySigned}`);
  return { result, hash: fresh[0]!.hash, passkeySignatures: passkeySigned };
}

/** Makes a passkey account, its vault and its recovery key on /start, with nothing but the starter XLM Veltrin sends it, and opens the vault. */
export async function startWithPasskey(device: Device, relayed: Relayed[], reader: Keypair, keys: RunKeys, onHeld: (held: HeldAccount) => void) {
  const { page } = device;
  const { feePayer } = await liveApi<StatusView>("GET", "/status");
  const feeAccount = feePayer?.account;
  const starterLimits = feePayer?.starter;
  assert(feeAccount !== undefined && starterLimits !== undefined, `${LIVE_API} sends no starter XLM`);
  const starterUnits = parseUnits(starterLimits.perAccountXlm, 7);

  await page.goto(`${APP}/start`);
  const created = await signedStep(device, relayed, "make the passkey and the account", async () => {
    await enabledButton(page, "Create your passkey").waitFor({ timeout: MINUTE });
    await page.getByRole("button", { name: "Create your passkey" }).click();
    await enabledButton(page, "Sign to create your vault").waitFor({ timeout: SIGNED_MS });
    const firstStep = page.locator(".setup-step").first();
    const accountHref = await firstStep.locator("a").first().getAttribute("href");
    const wallet = accountHref?.split("/").pop() ?? "";
    assert(StrKey.isValidContract(wallet), `the first step links ${accountHref}, not an account`);
    return { wallet, createdIn: linkedHash(await firstStep.getByRole("link", { name: /Created in/ }).getAttribute("href")) };
  });
  const { wallet } = created.result;
  const vault = vaultOf(wallet);
  assert(created.hash === created.result.createdIn, `the page says the account was made in ${created.result.createdIn}, the relay sent ${created.hash}`);
  assert((await retried("reading the account's code", () => contractWasm(wallet))) === SMART_ACCOUNT_WASM, `${wallet} doesn't run stellar-accounts v0.8.0`);
  const deployFee = await feeSourceOf(created.hash);
  assert(deployFee === feeAccount, `the account's deployment was paid by ${deployFee}, not the fee account`);

  const starter = await until("the starter XLM landing", STARTER_MS, async () => {
    const view = await liveApi<StarterView>("GET", `/accounts/${wallet}/starter`);
    assert(view.blocked === null || view.blocked === "account" || view.sent !== null, `the API won't send starter XLM: ${view.blocked}`);
    return view.sent?.landed ? { ...view, sent: view.sent } : null;
  });
  await page.getByText(new RegExp(`Veltrin (sent|is sending) your account ${starter.amount} testnet XLM`)).waitFor({ timeout: MINUTE });
  const starterPayer = await feeSourceOf(starter.sent.tx);
  assert(starterPayer === feeAccount, `the starter XLM was sent by ${starterPayer}, not the fee account ${feeAccount}`);
  const accountXlm = await balanceOf(reader, STELLAR.xlm, wallet);
  assert(accountXlm === starterUnits, `the account holds ${accountXlm} XLM after the starter send, expected ${starterUnits}`);

  const vaultMade = await signedStep(device, relayed, "create the vault", async () => {
    await page.getByRole("button", { name: "Sign to create your vault" }).click();
    await enabledButton(page, "Sign to add a recovery key").waitFor({ timeout: SIGNED_MS });
  });
  assert((await retried("reading the vault's code", () => contractWasm(vault))) === VAULT_WASM, `${vault} doesn't run this tree's vault code`);
  const config = await vaultRead<{ owner: string; pool: string }>(reader, vault, "config");
  assert(config.owner === wallet, `the vault's owner is ${config.owner}, not the passkey account`);
  const pool = await vaultPool(reader, vault);

  const recoveryAdded = await signedStep(device, relayed, "add the recovery key", async () => {
    await page.getByRole("button", { name: "Sign to add a recovery key" }).click();
    await page.locator(".recovery-text").waitFor({ timeout: SIGNED_MS });
    return page.locator(".recovery-text").innerText();
  });
  const secret = /\bS[A-Z2-7]{55}\b/.exec(recoveryAdded.result)?.[0];
  assert(secret !== undefined && recoveryAdded.result.includes(wallet), "the saved recovery text names no key for this account");
  const recovery = Keypair.fromSecret(secret);
  const { rules } = await liveApi<{ rules: ContextRule[] }>("GET", `/accounts/${wallet}/rules`);
  const recoveryRule = rules.find(
    (rule) => rule.context.kind === "call" && rule.context.contract === wallet && rule.signers.some((signer) => signer.kind === "ed25519" && signer.publicKey === recovery.publicKey()),
  );
  assert(recoveryRule !== undefined, `the account lists no rule for the recovery key ${recovery.publicKey()}`);
  onHeld({ wallet, vault, rule: recoveryRule.id, recovery });
  keys.holds({ wallet, vault, signer: "recoveryKey", rule: recoveryRule.id, escalate: true }, recovery);

  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Open your vault" }).click();
  await page.waitForURL(/\/app\/fund$/, { timeout: MINUTE });
  const fundTitle = `Veltrin sent your account ${starter.amount} testnet XLM to start`;
  await page.getByText(fundTitle).waitFor({ timeout: MINUTE });
  const fundLink = linkedHash(await page.getByRole("link", { name: /See the transfer/ }).getAttribute("href"));
  assert(fundLink === starter.sent.tx, `/app/fund links ${fundLink}, not the starter send ${starter.sent.tx}`);
  return { wallet, vault, feeAccount, starterLimits, starterUnits, created, starter, starterPayer, accountXlm, vaultMade, config, pool, recoveryAdded, recovery, recoveryRule, fundTitle };
}
