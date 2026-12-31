/**
 * Runs Veltrin's whole loop on veltrin.xyz with a passkey: a payment from credit, then income that
 * repays it by the owner's rule.
 *
 * Chrome, with a passkey held by its WebAuthn authenticator, makes an account, a vault and a recovery
 * key on the deployed /start and pledges the 20 testnet XLM Veltrin sends. The passkey sets a rule of
 * 50% to the debt, 20% to the reserve and 30% to the owner, opens a 2 USDC invoice, and pays 1 USDC to
 * Base Sepolia from credit. Veltrin's demo payer then pays the invoice from Base, and the vault splits
 * it with no signature from the owner. A second window keeps Home open the whole time, and a third is
 * the payer's, on the checkout page. The gate reads every step back from the chain and the API.
 *
 * With SCREEN_DIR set, it records the three windows there. At the end, or as soon as a step fails, the
 * recovery key empties the account and its vault into the project's owner account, as passkey-starter.ts
 * does, and waits in internal/gate-keys/ until that has worked.
 *
 *   pnpm gate scripts/gates/passkey-loop.ts
 */
import { Keypair } from "@stellar/stellar-sdk";
import { isHex, keccak256, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseUsdcBalance } from "@veltrin/chains/base";
import { ED25519_VERIFIER, STELLAR } from "@veltrin/chains/network";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { balanceOf, vaultRead } from "@veltrin/chains/vault";
import { record } from "./lib/evidence.ts";
import { LIVE_API, liveApi } from "./lib/live-api.ts";
import {
  APP,
  checkRelayed,
  CIRCLE_MS,
  enabledButton,
  LOAD_MS,
  MINUTE,
  openDevice,
  passkeySignatures,
  receiptOf,
  SECOND,
  SIGNED_MS,
  signedStep,
  signWithPasskey,
  startWithPasskey,
  until,
  type HeldAccount,
  type InvoiceView,
  type Relayed,
  type StatusView,
} from "./lib/passkey-app.ts";
import { feePayer, recoverHeld, retried, vaultPosition } from "./lib/policy-run.ts";
import { keepRunKeys } from "./lib/run-keys.ts";
import { launchScreen, openScreen, SCREEN } from "./lib/screen.ts";
import { RUN } from "./lib/vault.ts";

const PAYMENT = "1.00";
const PAYMENT_UNITS = 1_000_000n;
const INVOICE = "2.00";
const INVOICE_TITLE = "Logo design";
const RULE = { repay: "50", reserve: "20", most: "50" };
const RULE_BPS = { repay: 5_000, reserve: 2_000 };
/** XLM the throwaway fee key gets for the cleanup's few transactions. It merges back after. */
const FEE_KEY_XLM = "10";
/** USDC the owner account may have to add at the end if the run stops before the income lands. */
const TOP_UP_ROOM = 12_000_000n;
const SCALE = 2;
/** How long each result stays on screen, so a person watching the recording can read it. */
const READ_MS = 3 * SECOND;
/** Home reads the vault again within 20 seconds of a change, sooner while money is moving. */
const HOME_MS = 45 * SECOND;

const directory = process.env.SCREEN_DIR || null;
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const baseSecret = requireEnv("BASE_SECRET");
assert(isHex(baseSecret), "BASE_SECRET isn't hex");
const payee = privateKeyToAccount(keccak256(baseSecret)).address;
const feeKey = Keypair.random();
const fees = feePayer(owner, feeKey);

let held: HeldAccount | undefined;

async function cleanup(): Promise<{ done: boolean; result: unknown }> {
  const left = held;
  if (!left) {
    console.error("the run never got its recovery key, so the starter XLM stays with the passkey and the owner account sent nothing");
    return { done: true, result: null };
  }
  try {
    const funded = await retried("funding the fee key", () => fees.fund(FEE_KEY_XLM));
    const emptied = await retried("emptying the account and the vault with the recovery key", () => recoverHeld(owner, fees, { verifier: ED25519_VERIFIER, key: left.recovery }, left.rule, left));
    const feeKeyMergedBack = await retried("merging the fee key back", () => fees.merge());
    return { done: true, result: { feeKey: { address: feeKey.publicKey(), funded }, emptied, feeKeyMergedBack } };
  } catch (error) {
    const failed = error instanceof Error ? error.message : String(error);
    console.error(`the cleanup failed: ${failed}`);
    return { done: false, result: { failed } };
  }
}

async function loop(relayed: Relayed[], keys: ReturnType<typeof keepRunKeys>) {
  const windows = await Promise.all([launchScreen(SCALE), launchScreen(SCALE), launchScreen(SCALE)]);
  try {
    const [ownerWindow, homeWindow, payerWindow] = windows;
    const device = await openDevice(ownerWindow!, relayed, SCREEN);
    const { page, cdp, authenticatorId } = device;
    const step = <T>(label: string, run: () => Promise<T>) => signedStep(device, relayed, label, run);

    const { wallet, vault, pool, feeAccount, starter, starterUnits, created, vaultMade, recoveryAdded } = await startWithPasskey(device, relayed, owner, keys, (made) => {
      held = made;
    });

    const deposit = await step("pledge the starter XLM", async () => {
      const card = page.locator("section.action-card", { has: page.getByRole("heading", { name: "Add XLM as collateral" }) });
      await card.getByLabel("Amount").fill(starter.amount.replace(/\.0+$/, ""));
      await card.getByRole("button", { name: "Add XLM" }).click();
      await signWithPasskey(page);
      await card.locator(".notice-done, .notice-info").waitFor({ timeout: SIGNED_MS });
    });
    assert((await balanceOf(owner, STELLAR.xlm, wallet)) === 0n, "the account kept XLM it should have pledged");

    await page.goto(`${APP}/app/rules`);
    const ruleSet = await step("set the rule", async () => {
      await page.locator("#rule-repay").fill(RULE.repay);
      await page.locator("#rule-reserve").fill(RULE.reserve);
      await page.locator("#rule-max").fill(RULE.most);
      await page.getByRole("button", { name: "Set the rule" }).click();
      await signWithPasskey(page);
      await page.getByRole("button", { name: "Save the rule" }).waitFor({ timeout: SIGNED_MS });
    });
    const rule = await vaultRead<{ repay_bps: number; reserve_bps: number; max_repay: bigint }>(owner, vault, "rule");
    assert(rule.repay_bps === RULE_BPS.repay && rule.reserve_bps === RULE_BPS.reserve, `the vault's rule is ${rule.repay_bps} and ${rule.reserve_bps} basis points`);

    await page.goto(`${APP}/app/invoices/new`);
    await page.getByLabel(/^Title/).fill(INVOICE_TITLE);
    await page.getByLabel("Amount").fill(INVOICE);
    const opened = await step("open the invoice's address", async () => {
      await page.getByRole("button", { name: "Create and sign to open it" }).click();
      await signWithPasskey(page);
      await page.waitForURL(/\/app\/invoices\/[0-9a-f-]{36}$/, { timeout: SIGNED_MS });
      return page.url().split("/").pop() ?? "";
    });
    const before = await vaultPosition(owner, vault, pool);
    assert(before.debt === 0n && before.collateralShares > 0n, `the vault starts with ${before.debt} owed`);

    const session = await page.evaluate(() => localStorage.getItem("veltrin.session"));
    assert(session !== null, "the app stored no session");
    const home = await (await homeWindow!.newContext(SCREEN)).newPage();
    home.setDefaultNavigationTimeout(LOAD_MS);
    await home.addInitScript((stored) => localStorage.setItem("veltrin.session", stored), session);
    await Promise.all([page, home].map((window) => window.goto(`${APP}/app`, { waitUntil: "networkidle" })));
    const borrowed = home.locator(".home-credit .home-figure b");
    await borrowed.waitFor({ timeout: MINUTE });
    assert((await borrowed.innerText()) === "0.00", `Home says ${await borrowed.innerText()} is borrowed before the payment`);
    const ownerScreen = await openScreen(page, "owner", directory, SCALE);
    const homeScreen = await openScreen(home, "home", directory, SCALE);

    ownerScreen.mark("home");
    homeScreen.mark("nothing owed");
    await sleep(READ_MS);
    await Promise.all([ownerScreen.still("home"), homeScreen.still("nothing-owed")]);
    await ownerScreen.press(page.getByRole("link", { name: "Pay someone" }).first(), "Pay someone");
    const chain = page.getByRole("radiogroup", { name: "Chain the payment arrives on" }).getByRole("radio", { name: /Base Sepolia/ });
    await chain.waitFor({ timeout: MINUTE });
    await ownerScreen.press(chain, "Base Sepolia");
    await ownerScreen.press(page.locator("#recipient"), "Recipient");
    await page.locator("#recipient").fill(payee);
    await sleep(SECOND);
    await ownerScreen.type(page.locator("#amount"), PAYMENT, "Amount");
    await sleep(SECOND);
    await ownerScreen.press(page.getByRole("button", { name: "Review payment" }), "Review payment");
    const credit = page.getByRole("radio", { name: /Borrow against what you hold/ });
    await credit.waitFor({ timeout: MINUTE });
    assert((await credit.getAttribute("aria-disabled")) === null, `paying from credit can't be used: ${await credit.innerText()}`);
    ownerScreen.mark("plans");
    await sleep(READ_MS);
    await ownerScreen.still("plans");
    await ownerScreen.press(credit, "Borrow against what you hold");
    await sleep(READ_MS);
    await ownerScreen.still("borrow");
    const heldOnBase = await baseUsdcBalance(payee);
    const signaturesBefore = await passkeySignatures(cdp, authenticatorId);
    await ownerScreen.press(enabledButton(page, /^Sign and pay/), "Sign and pay");
    const sign = enabledButton(page, "Sign with passkey");
    await sign.waitFor({ timeout: SIGNED_MS });
    ownerScreen.mark("passkey");
    await sleep(SECOND);
    await ownerScreen.press(sign, "Sign with passkey");
    await page.waitForURL(/\/app\/pay\/[0-9a-f-]{36}$/, { timeout: SIGNED_MS });
    ownerScreen.mark("payment sent");
    const transfer = page.url().split("/").pop() ?? "";
    const paid = await receiptOf(transfer, (receipt) => receipt.funds === "delivered" && receipt.transactions.mint !== null);
    const paymentSignatures = (await passkeySignatures(cdp, authenticatorId)) - signaturesBefore;
    await page.getByRole("heading", { name: "Check it yourself" }).waitFor({ timeout: MINUTE });
    await page.getByText("Recipient got").waitFor({ timeout: MINUTE });
    ownerScreen.mark("payment delivered");
    await sleep(READ_MS);
    await ownerScreen.still("delivered");
    await page.getByRole("heading", { name: "Check it yourself" }).evaluate((heading) => heading.scrollIntoView({ block: "center", behavior: "smooth" }));
    await sleep(READ_MS);
    await ownerScreen.still("hashes");

    const afterPayment = await vaultPosition(owner, vault, pool);
    assert(afterPayment.debt > PAYMENT_UNITS * 10n, `after paying from credit, the vault owes ${afterPayment.debt}`);
    const owedAfterPayment = await until("Home showing the debt", HOME_MS, async () => ((await borrowed.innerText()) === "0.00" ? null : borrowed.innerText()), 200);
    homeScreen.mark("debt after the payment");
    await sleep(READ_MS);
    await homeScreen.still("owed-after-payment");
    const mintHash = paid.transactions.mint?.hash;
    assert(mintHash !== undefined && isHex(mintHash), `the receipt's mint ${mintHash} isn't an EVM hash`);
    const mint = await base.waitForTransactionReceipt({ hash: mintHash });
    assert(mint.status === "success", `the mint on Base ${mint.transactionHash} failed`);
    const receivedOnBase = (await baseUsdcBalance(payee)) - heldOnBase;
    assert(receivedOnBase === PAYMENT_UNITS, `the recipient got ${receivedOnBase} on Base, not ${PAYMENT_UNITS}`);

    const ownerRelayed = relayed.length;
    const signaturesBeforeIncome = await passkeySignatures(cdp, authenticatorId);
    const payer = await (await payerWindow!.newContext(SCREEN)).newPage();
    payer.setDefaultNavigationTimeout(LOAD_MS);
    await payer.goto(`${APP}/checkout/${opened.result}`, { waitUntil: "networkidle" });
    const payerScreen = await openScreen(payer, "payer", directory, SCALE);
    payerScreen.mark("checkout");
    await sleep(READ_MS);
    await payerScreen.still("checkout");
    await payerScreen.press(enabledButton(payer, /^Ask the demo payer to send/), "Pay the invoice");
    const invoice = await until("the demo payer's payment", CIRCLE_MS, async () => {
      const view = await liveApi<InvoiceView>("GET", `/invoices/${opened.result}`);
      return view.payments.length > 0 ? view : null;
    }, SECOND);
    payerScreen.mark("invoice paid on Base");
    const incomeId = invoice.payments[0]!.transfer;
    await page.goto(`${APP}/app/activity/${incomeId}`);
    ownerScreen.mark("income on its way");
    const income = await receiptOf(incomeId, (receipt) => receipt.transactions.allocation !== null && receipt.allocation !== null);
    const splitHeading = page.getByRole("heading", { name: "How this payment split" });
    await splitHeading.waitFor({ timeout: MINUTE });
    ownerScreen.mark("income split");
    await sleep(SECOND);
    await splitHeading.evaluate((heading) => heading.scrollIntoView({ block: "center", behavior: "smooth" }));
    await sleep(READ_MS);
    await ownerScreen.still("split");
    const owedAfterIncome = await until("Home showing the repayment", HOME_MS, async () => ((await borrowed.innerText()) === owedAfterPayment ? null : borrowed.innerText()), 200);
    homeScreen.mark("debt after the income");
    await sleep(READ_MS);
    await homeScreen.still("owed-after-income");
    await payerScreen.still("invoice-paid");
    await Promise.all([ownerScreen.stop(), homeScreen.stop(), payerScreen.stop()]);

    const split = income.allocation!;
    const received = BigInt(split.received);
    assert(received >= parseUnits(INVOICE, 7), `the vault received ${received}, less than the invoice`);
    assert(BigInt(split.repaid) === received / 2n && BigInt(split.reserved) === received / 5n, `the rule split ${JSON.stringify(split)}`);
    assert(relayed.length === ownerRelayed && (await passkeySignatures(cdp, authenticatorId)) === signaturesBeforeIncome, "the owner signed something while the income landed");
    const afterIncome = await vaultPosition(owner, vault, pool);
    assert(afterIncome.collateralShares === before.collateralShares, `the vault's XLM went from ${before.collateralShares} to ${afterIncome.collateralShares}`);
    assert(afterPayment.debt - afterIncome.debt <= BigInt(split.repaid) && afterIncome.debtShares < afterPayment.debtShares, `the debt went from ${afterPayment.debt} to ${afterIncome.debt}`);

    const payment = { hash: paid.transactions.burn.hash, passkeySignatures: paymentSignatures };
    assert(payment.passkeySignatures === 1, `the payment took ${payment.passkeySignatures} passkey signatures`);
    for (const { hash } of [vaultMade, recoveryAdded, deposit, ruleSet, opened, payment]) await checkRelayed(hash, wallet, feeAccount, "passkey");

    return {
      meaning:
        "A passkey account made on the deployed veltrin.xyz/start paid 1 USDC to Base Sepolia from credit against the 20 testnet XLM Veltrin sent it, then a 2 USDC invoice paid from Base was split by the owner's rule: half to the debt, a fifth to the reserve and the rest to the owner. The owner signed the payment once and signed nothing while the income landed. Every call went through Veltrin's fee relay. Veltrin's own test keys play both sides: the demo payer pays the invoice, and the recipient on Base is a key derived from the project's own. The passkey was held by Chrome's WebAuthn authenticator, in a headless browser driven by the gate.",
      app: APP,
      api: LIVE_API,
      smartAccount: { address: wallet, deployed: created.hash },
      vault: { address: vault, pool, deploy: vaultMade.hash },
      starter: { amount: starter.amount, unit: "XLM", tx: starter.sent.tx },
      deposit: { hash: deposit.hash, asset: "XLM", amount: starterUnits },
      rule: { hash: ruleSet.hash, repayBps: rule.repay_bps, reserveBps: rule.reserve_bps, maxRepay: rule.max_repay },
      before,
      payment: { ...payment, transfer, destination: "Base Sepolia", recipient: payee, sent: paid.sent, delivered: paid.delivered, fee: paid.fee, mint: { hash: mint.transactionHash, block: mint.blockNumber }, receivedOnBase },
      afterPayment,
      income: { invoice: opened.result, opened: opened.hash, amount: INVOICE, paidBy: "Veltrin's demo payer, from Base Sepolia", transfer: incomeId, burn: income.transactions.burn, mint: income.transactions.mint, allocation: { ...income.transactions.allocation, split } },
      afterIncome,
      shownOnHome: { borrowedBefore: "0.00", borrowedAfterPayment: owedAfterPayment, borrowedAfterIncome: owedAfterIncome },
      unit: "XLM and USDC in Stellar's seven decimals, except the API's and the form's amounts, which are in whole USDC or XLM. Debt and collateral shares are the pool's own units",
    };
  } finally {
    await Promise.all(windows.map((window) => window.close()));
  }
}

const status = await liveApi<StatusView>("GET", "/status");
assert(status.demoPayer.available && parseUnits(status.demoPayer.leftToday, 7) >= parseUnits(INVOICE, 7), `the demo payer has ${status.demoPayer.leftToday} USDC left today, less than the ${INVOICE} USDC invoice`);
const spare = await balanceOf(owner, STELLAR.usdc, owner.publicKey());
assert(spare >= TOP_UP_ROOM, `${owner.publicKey()} holds ${spare} USDC, less than the ${TOP_UP_ROOM} the cleanup may need to repay the debt`);

const keys = keepRunKeys("scripts/gates/passkey-loop.ts", owner.publicKey(), feeKey, {});
const relayed: Relayed[] = [];
let observed: Awaited<ReturnType<typeof loop>> | undefined;
let failure: unknown;
try {
  observed = await loop(relayed, keys);
} catch (error) {
  failure = error;
  console.error(`the run failed: ${error instanceof Error ? error.message : String(error)}`);
}

const unwound = await cleanup();
if (observed) await record(`passkey-loop-${RUN}`, { ...observed, relayed, unwound: unwound.result }, "passkeys");
if (unwound.done) keys.release();
else console.error(`the run's keys stay in ${keys.path} until \`pnpm gate scripts/sweep-gate-keys.ts\` returns what they hold`);
if (failure) throw failure;
