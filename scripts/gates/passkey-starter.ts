/**
 * Runs the whole demo a visitor runs on veltrin.xyz with nothing but a passkey: no wallet, no faucet,
 * and nothing from the project's owner account until the run is over.
 *
 * Headless Chrome, with a passkey held by Chrome's WebAuthn authenticator, opens the deployed /start
 * and makes a passkey account through Veltrin's fee relay, which sends it 20 testnet XLM from the fee
 * account. On the deployed app the passkey then creates the account's vault and its recovery key,
 * pledges the XLM, pays 1 USDC to Base Sepolia from credit, sets a rule that sends income on to the
 * account, and opens an invoice that Veltrin's demo payer pays from Base. The account adds that income
 * to the vault as cash and turns on automatic repayment with a daily cap below the debt. Veltrin's
 * worker repays up to the cap, signed by the scheduler key alone, and the passkey turns it off again.
 * Then a second browser with an authenticator of its own, a new device, uses the saved recovery key on
 * /recover: its new passkey alone pays someone from the vault's cash, and the first passkey, still
 * signing alone, removes the new one in Settings.
 * The gate reads every step back from the chain and the API rather than trusting the page, and the
 * passkey's signature counter shows which steps it signed.
 *
 * At the end, or as soon as a step fails, the recovery key /start made empties the account and its
 * vault into the project's owner account, which tops up the last of the debt if the cash falls short,
 * and a throwaway fee key pays for that and merges back. From the moment the recovery key exists it
 * waits in internal/gate-keys/ for `pnpm gate scripts/sweep-gate-keys.ts`. Until then the account holds
 * only its starter XLM, which stays with the passkey if the run dies in that window.
 *
 *   pnpm gate scripts/gates/passkey-starter.ts
 */
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { chromium, type Browser, type CDPSession, type Locator, type Page } from "playwright-core";
import { formatUnits, isHex, keccak256, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { vaultOf } from "@veltrin/chains/addresses";
import type { ContextRule } from "@veltrin/chains/account-rules";
import { base, baseUsdcBalance } from "@veltrin/chains/base";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_WASM, WEBAUTHN_VERIFIER } from "@veltrin/chains/network";
import { policySchedule } from "@veltrin/chains/policy";
import { arg, contractWasm } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { balanceOf, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { record } from "./lib/evidence.ts";
import { feeSourceOf, LIVE_API, liveApi } from "./lib/live-api.ts";
import { callOf, feePayer, recoverHeld, retried, sent, vaultPosition } from "./lib/policy-run.ts";
import { keepRunKeys } from "./lib/run-keys.ts";
import { authSigners, type AuthSigner } from "./lib/smart-account.ts";
import { RUN } from "./lib/vault.ts";

const APP = process.env.VELTRIN_APP || "https://veltrin.xyz";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** XLM the throwaway fee key gets for the cleanup's few transactions. It merges back after. */
const FEE_KEY_XLM = "10";
/** The payment to Base, in USDC as the pay form takes it. */
const PAYMENT = "1";
/** The invoice the demo payer pays. It only has to cover the cap, so the demo payer's test funds last. */
const INVOICE = "0.5";
/** The invoice in Stellar's seven decimals. */
const INVOICE_UNITS = 5_000_000n;
/** The daily cap the passkey turns on, below the debt and the cash, so the repayment shows the cap holding. */
const CAP = "0.3";
const CAP_UNITS = 3_000_000n;
/** What the recovered device pays from cash. The vault holds 0.2 USDC by then, and Circle's fee is about 0.053. */
const RECOVERED_PAYMENT = "0.1";
/** USDC the owner account may have to add at the end, for the debt the cash doesn't cover, with room for interest. */
const TOP_UP_ROOM = 12_000_000n;
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const SIGNED_MS = 2 * MINUTE;
const STARTER_MS = 3 * MINUTE;
const CIRCLE_MS = 30 * MINUTE;
/** The worker looks every minute and waits 30 seconds past due, so a few minutes is plenty. */
const WORKER_MS = 8 * MINUTE;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const baseSecret = requireEnv("BASE_SECRET");
assert(isHex(baseSecret), "BASE_SECRET isn't hex");
const payee = privateKeyToAccount(keccak256(baseSecret)).address;
const feeKey = Keypair.random();
const fees = feePayer(owner, feeKey);

interface StatusView {
  feePayer: { account: string; balanceXlm: string; starter?: { perAccountXlm: string; perDayXlm: string; floorXlm: string } } | null;
  demoPayer: { available: boolean; leftToday: string };
}
interface StarterView {
  amount: string;
  sent: { tx: string; bookedAt: string; landed: boolean; ledger: number | null } | null;
  blocked: string | null;
}
interface ChainTransaction {
  chain: string;
  hash: string;
  url: string;
}
interface ReceiptView {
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
interface InvoiceView {
  id: string;
  status: string;
  collection: string;
  payments: { transfer: string; state: string }[];
}
interface RepayRuleView {
  id: string;
  cap: string;
  ruleId: number | null;
  status: "asked" | "live" | "removed";
  repayments: { tx: string; amount: string; sentAt: string; status: "sent" | "landed" | "failed"; ledger: number | null }[];
}
interface Relayed {
  path: string;
  hash: string;
  status: string;
  ledger: number | null;
}

/** Set once the recovery key holds its rule, from which point it can empty the account and the vault without the passkey. */
let held: { wallet: string; vault: string; rule: number; recovery: Keypair } | undefined;
/** Set while automatic repayment is on, so a failure turns it off before the cleanup empties the vault. */
let scheduled: { vault: string; id: string; ruleId: number } | undefined;

const linkedHash = (href: string | null): string => {
  const match = /\/tx\/([0-9a-f]{64})/.exec(href ?? "");
  assert(match?.[1] !== undefined, `${href} doesn't link a transaction`);
  return match[1];
};

async function until<T>(what: string, timeoutMs: number, look: () => Promise<T | null>, everyMs = 10 * SECOND): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await look();
    if (found !== null) return found;
    if (Date.now() > deadline) throw new Error(`${what} didn't happen within ${Math.round(timeoutMs / MINUTE)} minutes`);
    await sleep(everyMs);
  }
}

/** How many signatures Chrome's authenticator has made with the passkey so far, none before the passkey exists. */
async function passkeySignatures(cdp: CDPSession, authenticatorId: string): Promise<number> {
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  assert(credentials.length <= 1, `the authenticator holds ${credentials.length} passkeys, expected 1`);
  return credentials[0]?.signCount ?? 0;
}

const enabledButton = (scope: Page | Locator, name: string | RegExp): Locator => scope.getByRole("button", { name }).and(scope.locator(":not([disabled])"));

async function signWithPasskey(page: Page): Promise<void> {
  const button = enabledButton(page, "Sign with passkey");
  await button.waitFor({ timeout: SIGNED_MS });
  await button.click();
}

/** Every relayed transaction must have landed, been paid by Veltrin's fee account and, for the owner's calls, been signed by the passkey alone. */
async function checkRelayed(hash: string, wallet: string, feeAccount: string, signedBy: "passkey" | "none"): Promise<AuthSigner[]> {
  const payer = await retried("reading who paid the fee", () => feeSourceOf(hash));
  assert(payer === feeAccount, `${hash} was paid by ${payer}, not Veltrin's fee account ${feeAccount}`);
  if (signedBy === "none") return [];
  const signers = await retried("reading who signed", () => authSigners(hash, wallet));
  assert(signers.length === 1 && signers[0]!.verifier === WEBAUTHN_VERIFIER, `${hash} was signed by ${JSON.stringify(signers)}, not the passkey alone`);
  return signers;
}

async function receiptOf(transfer: string, done: (receipt: ReceiptView) => boolean): Promise<ReceiptView> {
  return until(`transfer ${transfer}`, CIRCLE_MS, async () => {
    const receipt = await liveApi<ReceiptView>("GET", `/receipts/${transfer}`);
    assert(receipt.funds !== "not_sent" && receipt.funds !== "needs_attention", `transfer ${transfer} is ${receipt.state}: ${receipt.problem ?? "no problem given"}`);
    return done(receipt) ? receipt : null;
  });
}

async function cleanup(): Promise<{ done: boolean; result: unknown }> {
  const left = held;
  if (!left) {
    console.error("the run never got its recovery key, so the starter XLM stays with the passkey and the owner account sent nothing");
    return { done: true, result: null };
  }
  const recovery = { verifier: ED25519_VERIFIER, key: left.recovery };
  try {
    const funded = await retried("funding the fee key", () => fees.fund(FEE_KEY_XLM));
    const steps: Record<string, unknown> = { feeKey: { address: feeKey.publicKey(), funded } };
    const on = scheduled;
    if (on) {
      const removed = sent(await fees.signedBy(left.wallet, recovery, left.rule, callOf(left.wallet, "remove_context_rule", [arg.u32(on.ruleId)])), "the recovery key turns automatic repayment off");
      await liveApi("POST", `/vaults/${on.vault}/repay-rule/${on.id}/removed`);
      scheduled = undefined;
      steps.automaticRepaymentRemoved = removed.sent;
    }
    steps.emptied = await retried("emptying the account and the vault with the recovery key", () => recoverHeld(owner, fees, recovery, left.rule, left));
    steps.feeKeyMergedBack = await retried("merging the fee key back", () => fees.merge());
    return { done: true, result: steps };
  } catch (error) {
    const failed = error instanceof Error ? error.message : String(error);
    console.error(`the cleanup failed: ${failed}`);
    return { done: false, result: { failed } };
  }
}

/** A browser window with a passkey authenticator of its own, as a separate device has. */
interface Device {
  page: Page;
  cdp: CDPSession;
  authenticatorId: string;
}

async function openDevice(browser: Browser, relayed: Relayed[]): Promise<Device> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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

async function demo(device: Device, newDevice: () => Promise<Device>, relayed: Relayed[], keys: ReturnType<typeof keepRunKeys>) {
  const { page, cdp, authenticatorId } = device;
  const status = await liveApi<StatusView>("GET", "/status");
  const feeAccount = status.feePayer?.account;
  const starterLimits = status.feePayer?.starter;
  assert(feeAccount !== undefined && starterLimits !== undefined, `${LIVE_API} sends no starter XLM`);
  const starterUnits = parseUnits(starterLimits.perAccountXlm, 7);

  const signedStep = async <T>(label: string, run: () => Promise<T>, on: Device = device): Promise<{ result: T; hash: string; passkeySignatures: number }> => {
    const before = relayed.length;
    const signaturesBefore = await passkeySignatures(on.cdp, on.authenticatorId);
    const result = await run();
    const fresh = await until(`${label}'s relayed transaction`, SIGNED_MS, async () => (relayed.length > before ? relayed.slice(before) : null), SECOND);
    assert(fresh.length === 1, `${label} relayed ${fresh.length} transactions, expected 1: ${JSON.stringify(fresh)}`);
    const passkeySigned = (await passkeySignatures(on.cdp, on.authenticatorId)) - signaturesBefore;
    console.error(`${label}: ${fresh[0]!.hash}, passkey signatures ${passkeySigned}`);
    return { result, hash: fresh[0]!.hash, passkeySignatures: passkeySigned };
  };

  await page.goto(`${APP}/start`);
  const created = await signedStep("make the passkey and the account", async () => {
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
  const accountXlm = await balanceOf(owner, STELLAR.xlm, wallet);
  assert(accountXlm === starterUnits, `the account holds ${accountXlm} XLM after the starter send, expected ${starterUnits}`);

  const vaultMade = await signedStep("create the vault", async () => {
    await page.getByRole("button", { name: "Sign to create your vault" }).click();
    await enabledButton(page, "Sign to add a recovery key").waitFor({ timeout: SIGNED_MS });
  });
  assert((await retried("reading the vault's code", () => contractWasm(vault))) === VAULT_WASM, `${vault} doesn't run this tree's vault code`);
  const config = await vaultRead<{ owner: string; pool: string }>(owner, vault, "config");
  assert(config.owner === wallet, `the vault's owner is ${config.owner}, not the passkey account`);
  const pool = await vaultPool(owner, vault);

  const recoveryAdded = await signedStep("add the recovery key", async () => {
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
  held = { wallet, vault, rule: recoveryRule.id, recovery };
  keys.holds({ wallet, vault, signer: "recoveryKey", rule: recoveryRule.id, escalate: true }, recovery);

  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Open your vault" }).click();
  await page.waitForURL(/\/app\/fund$/, { timeout: MINUTE });
  const fundTitle = `Veltrin sent your account ${starter.amount} testnet XLM to start`;
  await page.getByText(fundTitle).waitFor({ timeout: MINUTE });
  const fundLink = linkedHash(await page.getByRole("link", { name: /See the transfer/ }).getAttribute("href"));
  assert(fundLink === starter.sent.tx, `/app/fund links ${fundLink}, not the starter send ${starter.sent.tx}`);

  const relayedBeforeSignIn = relayed.length;
  const signaturesBeforeSignIn = await passkeySignatures(cdp, authenticatorId);
  await page.evaluate(() => localStorage.removeItem("veltrin.session"));
  await page.goto(`${APP}/recover`);
  await enabledButton(page, "Sign in with passkey").click({ timeout: MINUTE });
  await page.waitForURL(/\/app$/, { timeout: MINUTE });
  const session = await page.evaluate(() => localStorage.getItem("veltrin.session"));
  assert(session?.includes(wallet) === true, `signing in with the passkey opened ${session}, not ${wallet}`);
  const signedIn = {
    page: "/recover",
    account: wallet,
    passkeySignatures: (await passkeySignatures(cdp, authenticatorId)) - signaturesBeforeSignIn,
    relayed: relayed.length - relayedBeforeSignIn,
  };
  assert(signedIn.passkeySignatures === 1 && signedIn.relayed === 0, `signing in took ${signedIn.passkeySignatures} passkey signatures and relayed ${signedIn.relayed} transactions`);
  await page.goto(`${APP}/app/fund`);
  await page.getByText(fundTitle).waitFor({ timeout: MINUTE });

  const actionCard = (title: string): Locator => page.locator("section.action-card", { has: page.getByRole("heading", { name: title }) });
  const fundAction = async (title: string, amount: string, submit: string): Promise<void> => {
    const card = actionCard(title);
    await card.getByLabel("Amount").fill(amount);
    await card.getByRole("button", { name: submit }).click();
    await signWithPasskey(page);
    await card.locator(".notice-done, .notice-info").waitFor({ timeout: SIGNED_MS });
  };

  const xlm = formatUnits(starterUnits, 7);
  const deposit = await signedStep("pledge the starter XLM", () => fundAction("Add XLM as collateral", xlm, "Add XLM"));
  const afterDeposit = await vaultPosition(owner, vault, pool);
  assert(afterDeposit.collateralShares > 0n, "the pool shows no collateral for the vault");
  assert((await balanceOf(owner, STELLAR.xlm, wallet)) === 0n, "the account kept XLM it should have pledged");

  await page.goto(`${APP}/app/pay/new`);
  const chains = page.getByRole("radiogroup", { name: "Chain the payment arrives on" });
  if (await chains.isVisible({ timeout: 15 * SECOND }).catch(() => false)) await chains.getByRole("radio", { name: /Base Sepolia/ }).click();
  await page.locator("#recipient").fill(payee);
  await page.locator("#amount").fill(PAYMENT);
  await page.getByRole("button", { name: "Review payment" }).click();
  const credit = page.getByRole("radio", { name: /Borrow against what you hold/ });
  await credit.waitFor({ timeout: MINUTE });
  assert((await credit.getAttribute("aria-disabled")) === null, `paying from credit can't be used: ${await credit.innerText()}`);
  await credit.click();
  const heldOnBase = await baseUsdcBalance(payee);
  const signaturesBeforePayment = await passkeySignatures(cdp, authenticatorId);
  await enabledButton(page, /^Sign and pay/).click();
  await signWithPasskey(page);
  await page.waitForURL(/\/app\/pay\/[0-9a-f-]{36}$/, { timeout: SIGNED_MS });
  const transfer = page.url().split("/").pop() ?? "";
  const paid = await receiptOf(transfer, (receipt) => receipt.funds === "delivered" && receipt.transactions.mint !== null);
  const payment = { hash: paid.transactions.burn.hash, passkeySignatures: (await passkeySignatures(cdp, authenticatorId)) - signaturesBeforePayment, sentThrough: "POST /payments, which sends it from the fee account" };
  console.error(`pay 1 USDC to Base Sepolia from credit: ${payment.hash}, passkey signatures ${payment.passkeySignatures}`);
  const afterPayment = await vaultPosition(owner, vault, pool);
  assert(afterPayment.debt > 0n, `after paying from credit, the vault owes ${afterPayment.debt}`);
  const mintHash = paid.transactions.mint?.hash;
  assert(mintHash !== undefined && isHex(mintHash), `the receipt's mint ${mintHash} isn't an EVM hash`);
  const mint = await base.waitForTransactionReceipt({ hash: mintHash });
  assert(mint.status === "success", `the mint on Base ${mint.transactionHash} failed`);
  const receivedOnBase = (await baseUsdcBalance(payee)) - heldOnBase;

  await page.goto(`${APP}/app/rules`);
  const ruleSet = await signedStep("set a rule that sends all income on to the account", async () => {
    await page.locator("#rule-repay").fill("0");
    await page.locator("#rule-reserve").fill("0");
    await page.locator("#rule-max").fill("0");
    await page.getByRole("button", { name: "Set the rule" }).click();
    await signWithPasskey(page);
    await page.getByRole("button", { name: "Save the rule" }).waitFor({ timeout: SIGNED_MS });
  });
  const rule = await vaultRead<{ repay_bps: number; reserve_bps: number; max_repay: bigint }>(owner, vault, "rule");
  assert(rule.repay_bps === 0 && rule.reserve_bps === 0, `the vault's rule is ${JSON.stringify(rule, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value))}`);

  await page.goto(`${APP}/app/invoices/new`);
  await page.getByLabel(/^Title/).fill("Passkey demo");
  await page.getByLabel("Amount").fill(INVOICE);
  const opened = await signedStep("open the invoice's address", async () => {
    await page.getByRole("button", { name: "Create and sign to open it" }).click();
    await signWithPasskey(page);
    await page.waitForURL(/\/app\/invoices\/[0-9a-f-]{36}$/, { timeout: SIGNED_MS });
    return page.url().split("/").pop() ?? "";
  });
  const usdcBefore = await balanceOf(owner, STELLAR.usdc, wallet);
  await enabledButton(page, /^Ask the demo payer to send/).click();
  await page.getByRole("button", { name: "Sent. Watch it land" }).waitFor({ timeout: 2 * MINUTE });
  const invoice = await until("the demo payer's payment", CIRCLE_MS, async () => {
    const view = await liveApi<InvoiceView>("GET", `/invoices/${opened.result}`);
    return view.status === "paid" ? view : null;
  });
  assert(invoice.payments.length === 1, `the invoice has ${invoice.payments.length} payments`);
  const income = await receiptOf(invoice.payments[0]!.transfer, (receipt) => receipt.transactions.allocation !== null && receipt.allocation !== null);
  const split = income.allocation!;
  assert(BigInt(split.received) >= INVOICE_UNITS, `the vault received ${split.received}, less than the invoice's ${INVOICE_UNITS}`);
  assert(BigInt(split.released) === BigInt(split.received), `the rule released ${split.released} of ${split.received}`);
  const usdcAfter = await balanceOf(owner, STELLAR.usdc, wallet);
  assert(usdcAfter - usdcBefore === BigInt(split.released), `the account got ${usdcAfter - usdcBefore} USDC, the rule released ${split.released}`);

  await page.goto(`${APP}/app/fund`);
  const cashAdded = await signedStep("add the income as cash", () => fundAction("Add USDC as cash", formatUnits(usdcAfter, 7), "Add USDC"));
  const withCash = await vaultPosition(owner, vault, pool);
  assert(withCash.cash === usdcAfter, `the vault holds ${withCash.cash} cash, expected ${usdcAfter}`);
  assert(withCash.cash > CAP_UNITS && withCash.debt > CAP_UNITS, `cash ${withCash.cash} and debt ${withCash.debt} must both be over the cap, or the cap shows nothing`);

  await page.goto(`${APP}/app/rules`);
  const capOn = await signedStep("turn on automatic repayment with a daily cap", async () => {
    await page.getByLabel(/Most Veltrin may repay in a day/).fill(CAP);
    await page.getByRole("button", { name: "Sign and turn on" }).click();
    await signWithPasskey(page);
    await page.getByText(/0\.30 USDC a day/).first().waitFor({ timeout: SIGNED_MS });
  });
  const asked = await until("the API turning the rule on", 2 * MINUTE, async () => {
    const { rule: view } = await liveApi<{ rule: RepayRuleView | null }>("GET", `/vaults/${vault}/repay-rule`);
    return view?.status === "live" && view.ruleId !== null ? { ...view, ruleId: view.ruleId } : null;
  }, 5 * SECOND);
  scheduled = { vault, id: asked.id, ruleId: asked.ruleId };
  const schedule = await policySchedule(owner.publicKey(), wallet, asked.ruleId);
  assert(schedule !== null && schedule.kind === "repay" && schedule.vault === vault && schedule.maxAmount === CAP_UNITS, `the policy holds no ${CAP} USDC repayment cap for rule ${asked.ruleId}`);
  const beforeRepay = await vaultPosition(owner, vault, pool);

  const repayment = await until("the worker's repayment", WORKER_MS, async () => {
    const { rule: view } = await liveApi<{ rule: RepayRuleView | null }>("GET", `/vaults/${vault}/repay-rule`);
    const failed = view?.repayments.find(({ status: state }) => state === "failed");
    assert(!failed, `the worker's repayment ${failed?.tx} failed`);
    return view?.repayments.find(({ status: state }) => state === "landed") ?? null;
  });
  const schedulerSigners = await authSigners(repayment.tx, wallet);
  assert(
    schedulerSigners.length === 1 && schedulerSigners[0]!.verifier === ED25519_VERIFIER && schedulerSigners[0]!.key === schedule.scheduler.publicKey,
    `${repayment.tx} was signed by ${JSON.stringify(schedulerSigners)}, not the scheduler key alone`,
  );
  const repaymentPayer = await feeSourceOf(repayment.tx);
  assert(repaymentPayer === feeAccount, `${repayment.tx} was paid by ${repaymentPayer}, not the fee account`);
  const afterRepay = await vaultPosition(owner, vault, pool);
  assert(beforeRepay.cash - afterRepay.cash === CAP_UNITS, `the repayment took ${beforeRepay.cash - afterRepay.cash} of cash, not the cap ${CAP_UNITS}`);
  assert(afterRepay.debtShares < beforeRepay.debtShares, `the pool's debt shares didn't go down: ${beforeRepay.debtShares} to ${afterRepay.debtShares}`);

  await page.reload();
  const capOff = await signedStep("turn automatic repayment off", async () => {
    await enabledButton(page, "Turn off automatic repayment").click();
    await signWithPasskey(page);
    await page.getByRole("button", { name: "Sign and turn on" }).waitFor({ timeout: SIGNED_MS });
  });
  const dropped = await until("the API dropping the rule", 2 * MINUTE, async () => {
    const { rule: view } = await liveApi<{ rule: RepayRuleView | null }>("GET", `/vaults/${vault}/repay-rule`);
    return view === null || view.status === "removed" ? (view?.status ?? "gone") : null;
  }, 5 * SECOND);
  assert((await policySchedule(owner.publicKey(), wallet, asked.ruleId)) === null, `the policy still holds the schedule of rule ${asked.ruleId}`);
  scheduled = undefined;

  const second = await newDevice();
  await second.page.goto(`${APP}/recover`);
  await second.page.locator("#recovery-text").fill(recoveryAdded.result);
  await enabledButton(second.page, "Check the key").click({ timeout: MINUTE });
  const recovered = await signedStep(
    "the recovery key adds a second device's passkey",
    async () => {
      await enabledButton(second.page, "Make a passkey on this device").click({ timeout: MINUTE });
      await second.page.waitForURL(/\/app$/, { timeout: SIGNED_MS });
    },
    second,
  );
  const recoveredBy = await authSigners(recovered.hash, wallet);
  assert(recoveredBy.length === 1 && recoveredBy[0]!.verifier === ED25519_VERIFIER, `${recovered.hash} was signed by ${JSON.stringify(recoveredBy)}, not the recovery key alone`);
  const { rules: afterRecovery } = await liveApi<{ rules: ContextRule[] }>("GET", `/accounts/${wallet}/rules`);
  const passkeyRules = afterRecovery.filter(({ context, signers }) => context.kind === "default" && signers.every((signer) => signer.kind === "passkey"));
  assert(passkeyRules.length === 2 && passkeyRules.every(({ signers }) => signers.length === 1), `the two passkeys aren't each alone on a rule: ${JSON.stringify(passkeyRules)}`);

  await second.page.goto(`${APP}/app/pay/new`);
  const secondChains = second.page.getByRole("radiogroup", { name: "Chain the payment arrives on" });
  if (await secondChains.isVisible({ timeout: 15 * SECOND }).catch(() => false)) await secondChains.getByRole("radio", { name: /Base Sepolia/ }).click();
  await second.page.locator("#recipient").fill(payee);
  await second.page.locator("#amount").fill(RECOVERED_PAYMENT);
  await second.page.getByRole("button", { name: "Review payment" }).click();
  const fromCash = second.page.getByRole("radio", { name: /All from cash/ });
  await fromCash.waitFor({ timeout: MINUTE });
  await fromCash.click();
  const signaturesBeforeSecond = await passkeySignatures(second.cdp, second.authenticatorId);
  await enabledButton(second.page, /^Sign and pay/).click();
  await signWithPasskey(second.page);
  await second.page.waitForURL(/\/app\/pay\/[0-9a-f-]{36}$/, { timeout: SIGNED_MS });
  const secondTransfer = second.page.url().split("/").pop() ?? "";
  const secondPaid = await receiptOf(secondTransfer, (receipt) => receipt.funds === "delivered" && receipt.transactions.mint !== null);
  const secondSigners = await checkRelayed(secondPaid.transactions.burn.hash, wallet, feeAccount, "passkey");
  const recoveredPayment = {
    hash: secondPaid.transactions.burn.hash,
    transfer: secondTransfer,
    passkeySignatures: (await passkeySignatures(second.cdp, second.authenticatorId)) - signaturesBeforeSecond,
    sent: secondPaid.sent,
    delivered: secondPaid.delivered,
    mint: secondPaid.transactions.mint?.hash,
    signers: secondSigners,
  };
  assert(secondSigners[0]!.key !== (await authSigners(deposit.hash, wallet))[0]!.key, "the first device's passkey signed the recovered device's payment");
  console.error(`the recovered device pays ${RECOVERED_PAYMENT} USDC alone: ${recoveredPayment.hash}`);

  await page.goto(`${APP}/app/settings`);
  const deviceRemoved = await signedStep("the first passkey removes the second device", async () => {
    await enabledButton(page, "Remove").first().click({ timeout: MINUTE });
    await enabledButton(page, "Sign to remove it").click({ timeout: MINUTE });
    await page.getByText("One passkey signs for this account").waitFor({ timeout: SIGNED_MS });
  });

  const ownerSteps = { vaultMade, recoveryAdded: { ...recoveryAdded, result: undefined }, deposit, payment, ruleSet, opened, cashAdded, capOn, capOff, deviceRemoved };
  const signedByPasskey: Record<string, AuthSigner[]> = {};
  for (const [label, { hash }] of Object.entries(ownerSteps)) signedByPasskey[label] = await checkRelayed(hash, wallet, feeAccount, "passkey");

  const usdc = (units: bigint): string => formatUnits(units, 7);
  return {
    meaning:
      "A passkey account made on the deployed veltrin.xyz/start ran the whole demo with nothing else: no wallet, no faucet and nothing from the project's owner account. Veltrin's fee account sent it 20 testnet XLM once. With its session cleared, the passkey signed in again on /recover, which checks the passkey's signature against the account's signer and the account's deployment against how /start makes one. It pledged that XLM in its own vault, paid 1 USDC to Base Sepolia from credit, took in an invoice Veltrin's demo payer paid from Base, added that income as cash, and turned on automatic repayment with a daily cap. Veltrin's worker repaid the cap, signed by the scheduler key alone, and the passkey turned it off again. A second browser with an authenticator of its own then used the saved recovery key on /recover. Its new passkey, on a rule of its own, paid 0.1 USDC to Base from the vault's cash with no other signature, and the first passkey, still signing alone, removed it in Settings. Every call went through Veltrin's fee relay. The passkeys were held by Chrome's WebAuthn authenticators in a headless browser, driven by the gate, not by a person's device.",
    recoveredDevice: { added: { hash: recovered.hash, signedBy: "the recovery key alone", signers: recoveredBy }, rules: passkeyRules.map(({ id, name }) => ({ id, name })), payment: recoveredPayment, removed: { hash: deviceRemoved.hash, passkeySignatures: deviceRemoved.passkeySignatures } },
    app: APP,
    api: LIVE_API,
    browser: "Google Chrome, headless, with a CTAP2 platform authenticator added through Chrome's WebAuthn DevTools domain",
    feeAccount: { address: feeAccount, note: "Veltrin's fee account paid the fee of every transaction the account made, and sent the starter XLM." },
    smartAccount: { address: wallet, wasm: SMART_ACCOUNT_WASM, deployed: created.hash, passkeySignaturesToCreate: created.passkeySignatures },
    signIn: { ...signedIn, note: "One passkey signature and nothing sent: the page checked the assertion against the account's passkey signer, then the account's deployment through GET /accounts/:account/birth." },
    starter: { amount: starter.amount, unit: "XLM", tx: starter.sent.tx, ledger: starter.sent.ledger, from: starterPayer, accountHeldAfter: accountXlm, shownOnFundPage: fundTitle, limits: starterLimits },
    vault: { address: vault, owner: config.owner, pool, deploy: vaultMade },
    recovery: { publicKey: recovery.publicKey(), rule: recoveryRule.id, added: { hash: recoveryAdded.hash, passkeySignatures: recoveryAdded.passkeySignatures } },
    deposit: { ...deposit, asset: "XLM", amount: starterUnits, after: afterDeposit },
    payment: {
      ...payment,
      transfer,
      destination: "Base Sepolia",
      recipient: payee,
      plan: "Borrow against what you hold",
      sent: paid.sent,
      delivered: paid.delivered,
      fee: paid.fee,
      vaultAfter: afterPayment,
      mint: { hash: mint.transactionHash, block: mint.blockNumber },
      receivedOnBase,
    },
    rule: { ...ruleSet, repayBps: rule.repay_bps, reserveBps: rule.reserve_bps, note: "All income comes on to the account, so the cash the scheduler repays from is cash the owner added." },
    income: {
      invoice: opened.result,
      opened: { hash: opened.hash, passkeySignatures: opened.passkeySignatures },
      amount: INVOICE,
      paidBy: "Veltrin's demo payer, from Base Sepolia",
      transfer: income.id,
      burn: income.transactions.burn,
      mint: income.transactions.mint,
      allocation: { ...income.transactions.allocation, split },
      accountUsdcAfter: usdcAfter,
    },
    cashAdded: { ...cashAdded, amount: usdcAfter, vaultAfter: withCash },
    automaticRepayment: {
      on: { hash: capOn.hash, passkeySignatures: capOn.passkeySignatures, apiId: asked.id, ruleId: asked.ruleId, cap: CAP },
      policy: { maxAmount: schedule.maxAmount, periodSeconds: schedule.periodSeconds, scheduler: schedule.scheduler },
      repayment: { ...repayment, amount: usdc(CAP_UNITS), signedBy: "the scheduler key alone", signers: schedulerSigners, paidBy: repaymentPayer, before: beforeRepay, after: afterRepay },
      off: { hash: capOff.hash, passkeySignatures: capOff.passkeySignatures, apiAfter: dropped, policyAfter: null },
    },
    signedByPasskey,
    unit: "XLM and USDC in Stellar's seven decimals, except the API's and the form's amounts, which are in whole USDC or XLM. Debt and collateral shares are the pool's own units",
  };
}

const status = await liveApi<StatusView>("GET", "/status");
assert(status.demoPayer.available && parseUnits(status.demoPayer.leftToday, 7) >= INVOICE_UNITS, `the demo payer has ${status.demoPayer.leftToday} USDC left today, less than the ${INVOICE} USDC invoice`);
const spare = await balanceOf(owner, STELLAR.usdc, owner.publicKey());
assert(spare >= TOP_UP_ROOM, `${owner.publicKey()} holds ${spare} USDC, less than the ${TOP_UP_ROOM} the cleanup may need to repay the debt`);

const keys = keepRunKeys("scripts/gates/passkey-starter.ts", owner.publicKey(), feeKey, {});
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const relayed: Relayed[] = [];
let observed: Awaited<ReturnType<typeof demo>> | undefined;
let failure: unknown;
try {
  observed = await demo(await openDevice(browser, relayed), () => openDevice(browser, relayed), relayed, keys);
} catch (error) {
  failure = error;
  console.error(`the run failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser.close();
}

const unwound = await cleanup();
if (observed) await record(`passkey-starter-${RUN}`, { ...observed, relayed, unwound: unwound.result }, "passkeys");
if (unwound.done) keys.release();
else console.error(`the run's keys stay in ${keys.path} until \`pnpm gate scripts/sweep-gate-keys.ts\` returns what they hold`);
if (failure) throw failure;
