import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Keypair } from "@stellar/stellar-sdk";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { evmClient, gasCurrency } from "@veltrin/chains/evm";
import { STELLAR } from "@veltrin/chains/network";
import { oneAtATime } from "@veltrin/chains/one-at-a-time";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { payInvoice } from "@veltrin/chains/payment";
import { isPreflightBusy, requireEnv } from "@veltrin/chains/util";
import { xlmBalance } from "@veltrin/chains/stellar";
import { connect, migrate } from "@veltrin/store/database";
import { secondsSinceBeat } from "@veltrin/store/heartbeat";
import { sponsoredToday } from "@veltrin/store/sponsored";
import { starterSentToday } from "@veltrin/store/starter-funds";
import { runOfTransfer } from "@veltrin/store/schedules";
import { find, history, lastStepAt, paymentsAllocatedBy } from "@veltrin/store/transfers";
import { readDocs } from "@veltrin/docs/files";
import { accountBirth, accountRules, prepareNewPasskey, prepareRecoveryRule, prepareRuleRemoval, prepareSeparation } from "./accounts.ts";
import { FeeRelay } from "./fee-relay.ts";
import { checkChains, checkReadiness, type ChainHealth, type Readiness } from "./health.ts";
import { invoicePdf, invoicesCsv } from "./invoice-export.ts";
import { checkout, createInvoice, demoAllowance, demoPayment, getInvoice, openInvoice, printableInvoice, reportPayment, vaultInvoices, type DemoPayer } from "./invoices.ts";
import { handleMcp, rpcError, type McpSources } from "./mcp.ts";
import { RateLimiter, clientOf } from "./rate-limit.ts";
import { RequestError, createQuote, getQuote, prepareTransaction, submitPayment, type Sponsor } from "./payments.ts";
import { receiptFor } from "./receipt.ts";
import {
  askForAutomaticRepayment,
  askToRemoveAutomaticRepayment,
  confirmAutomaticRepayment,
  confirmAutomaticRepaymentRemoved,
  getRepayRule,
  schedulerSigner,
} from "./repay-rules.ts";
import { askToCancelSchedule, cancelSchedule, confirmSchedule, createSchedule, getSchedule, vaultSchedules } from "./schedules.ts";
import { STARTER_LIMITS, StarterFunds, starterOff } from "./starter-funds.ts";
import { feeRelayChain, starterChain, testnetChain } from "./testnet.ts";
import { buildVersion } from "./version.ts";
import { Prepared, prepareAction, prepareDeploy, readAction, readActivity, readPosition, relay, vaultFor } from "./vaults.ts";

const PORT = Number(process.env.PORT ?? 4000);
const version = buildVersion();
const MAX_BODY_BYTES = 64 * 1024;
/** Browsers on these origins may call the API. Everything else still works from a server or curl. */
const WEB_ORIGINS = new Set((process.env.WEB_ORIGINS ?? "http://localhost:5173").split(",").map((origin) => origin.trim()).filter(Boolean));
/** A position takes several reads. Several tabs polling one vault share one reading for this long. */
const POSITION_CACHE_MS = 5_000;

const SITE = "https://veltrin.xyz";
/** The web app that invoice PDFs and CSVs link to: APP_URL, else the deployed site when its origin may call this API, else the first origin that may. */
const APP_URL = process.env.APP_URL || (WEB_ORIGINS.has(SITE) ? SITE : ([...WEB_ORIGINS][0] ?? SITE));
/** Where a payer opens an invoice, printed on its PDF and in the CSV. */
const checkoutUrl = (id: string) => `${APP_URL}/checkout/${id}`;

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const CONTRACT = "C[A-Z2-7]{55}";
const ACCOUNT = "G[A-Z2-7]{55}";

const sql = connect(requireEnv("DATABASE_URL"));
await migrate(sql);
const prepared = new Prepared(sql);
const demoKey = process.env.DEMO_PAYER_SECRET;
/** Two payments signed at once would carry the same USDC permit nonce, so the second waits for the first. */
const demoTurn = oneAtATime();
const demoPayer: DemoPayer | null = demoKey
  ? {
      balance: () => baseUsdcBalance(privateKeyToAccount(demoKey as Hex).address),
      pay: (amount, collection) => demoTurn(() => payInvoice(demoKey as Hex, amount, collection, "fast")),
    }
  : null;
const feeKey = process.env.FEE_PAYER_SECRET;
const feePayer = feeKey ? Keypair.fromSecret(feeKey) : null;
/** Veltrin paying network fees on testnet. Off when no fee account key is set. */
const feeRelay = feePayer ? new FeeRelay(sql, feeRelayChain(feePayer)) : null;
const RELAY_OFF = "Veltrin isn't paying network fees right now";
/** How often the relay looks up what the network never answered for. */
const RESOLVE_MS = 30_000;
if (feeRelay) setInterval(() => void feeRelay.resolve().catch(console.error), RESOLVE_MS).unref();
/** Testnet XLM the fee account sends once to each passkey account made on /start. Off with the relay. */
const starter = feePayer && feeRelay ? new StarterFunds(sql, starterChain(feePayer), (work) => feeRelay.serially(work)) : null;
const chain = {
  ...testnetChain(requireEnv("READ_ACCOUNT")),
  sponsor: feeRelay ? ((func, auth, beforeSend) => feeRelay.sponsor(func, auth, undefined, beforeSend)) satisfies Sponsor : undefined,
};
/** The key Veltrin's worker repays and pays schedules with, as smart accounts' rules name it. Unset, both are off. */
const scheduler = schedulerSigner(process.env.SCHEDULER_PUBLIC_KEY);
const scheduleRules = { chain, scheduler };
/** Set only when a proxy that rewrites X-Forwarded-For sits in front, as in `deploy/Caddyfile.example`. */
const TRUST_PROXY = Boolean(process.env.TRUST_PROXY);
/** Each POST reads or writes the chain, so one client gets a few at once and one every five seconds after. */
const posts = new RateLimiter({ burst: 6, perMinute: 12 });
/** Each relayed transaction is paid for by Veltrin's fee account, so one client gets fewer still. */
const relays = new RateLimiter({ burst: 4, perMinute: 6 });
/** Reads are cheaper, and the app polls a few of them, so the allowance is wider. */
const gets = new RateLimiter({ burst: 60, perMinute: 120 });
/** The MCP server answers assistants that may chain a few tool calls per question, each one a request. */
const mcpCalls = new RateLimiter({ burst: 30, perMinute: 60 });
/** Readiness pings the RPC. A loop on /health must not turn the API into a relay that hammers it. */
const READINESS_CACHE_MS = 3_000;

/** The EVM chains are read far less often, since their public RPCs count every request against the payments that need them. */
const CHAINS_CACHE_MS = 60_000;

let readiness: { at: number; value: Promise<Readiness> } | undefined;
/** The last finished check of the EVM chains, null before the first. A slow RPC never holds up a readiness answer. */
let chainHealth: ChainHealth[] | null = null;
let chainsCheckedAt = 0;
async function cachedReadiness(): Promise<Readiness & { chains: ChainHealth[] | null }> {
  const now = Date.now();
  if (!readiness || now - readiness.at >= READINESS_CACHE_MS) readiness = { at: now, value: checkReadiness(STELLAR.rpcUrl, () => sql`SELECT 1`) };
  if (now - chainsCheckedAt >= CHAINS_CACHE_MS) {
    chainsCheckedAt = now;
    void checkChains(Object.values(EVM_CHAINS), (chain) => evmClient(chain).getBlock()).then((health) => (chainHealth = health));
  }
  return { ...(await readiness.value), chains: chainHealth };
}

const positions = new Map<string, { at: number; value: Promise<unknown> }>();
function cachedPosition(vault: string): Promise<unknown> {
  const now = Date.now();
  const cached = positions.get(vault);
  if (cached && now - cached.at < POSITION_CACHE_MS) return cached.value;
  const value = readPosition(sql, chain, vault);
  positions.set(vault, { at: now, value });
  value.catch(() => positions.delete(vault));
  return value;
}

const xlm = (stroops: bigint) => (Number(stroops) / 10_000_000).toFixed(7);

/** The fee account's balance and what it paid over the last day, or null with the relay off. */
async function feePayerStatus(): Promise<unknown> {
  if (!feePayer) return null;
  const unread = (error: unknown): null => {
    console.error(error);
    return null;
  };
  const [balance, today, started] = await Promise.all([xlmBalance(feePayer.publicKey()).catch(unread), sponsoredToday(sql, new Date()), starterSentToday(sql, new Date())]);
  return {
    account: feePayer.publicKey(),
    balanceXlm: balance === null ? null : xlm(balance),
    lastDay: { transactions: today.count, feesXlm: xlm(today.stroops) },
    starter: {
      perAccountXlm: xlm(STARTER_LIMITS.amount),
      perDayXlm: xlm(STARTER_LIMITS.perDay),
      floorXlm: xlm(STARTER_LIMITS.floor),
      lastDay: { accounts: started.accounts, xlm: xlm(started.amount) },
    },
  };
}

async function status(): Promise<unknown> {
  const [reading, step, beat, demo, fees] = await Promise.all([cachedReadiness(), lastStepAt(sql), secondsSinceBeat(sql), demoAllowance(sql, demoPayer), feePayerStatus()]);
  return { ...reading, worker: { lastStepAt: step?.toISOString() ?? null, checkedInSecondsAgo: beat }, demoPayer: demo, feePayer: fees };
}

async function receiptById(id: string): Promise<unknown> {
  const transfer = await find(sql, id);
  if (!transfer) return null;
  const [shared, run] = await Promise.all([transfer.allocationTx ? paymentsAllocatedBy(sql, transfer.allocationTx) : 1, runOfTransfer(sql, id)]);
  const scheduled = run && { schedule: run.schedule.id, dueOn: run.dueOn, memo: run.schedule.memo, everyDays: run.schedule.everyDays };
  return { ...receiptFor(transfer, await history(sql, id), Math.max(shared, 1)), scheduled: scheduled ?? null };
}

const mcpSources: McpSources = {
  docs: readDocs(),
  status,
  vault: async (vault) => {
    const [position, activity] = await Promise.all([cachedPosition(vault), readActivity(sql, vault)]);
    return { position, activity };
  },
  receipt: receiptById,
};

type Reply = [status: number, body: unknown];
type Handler = (params: string[], request: IncomingMessage) => Promise<Reply>;
const ok = (body: unknown): Reply => [200, body];

/** A body sent as a file rather than JSON. */
class Download {
  readonly type: string;
  readonly filename: string;
  readonly body: Uint8Array | string;
  constructor(type: string, filename: string, body: Uint8Array | string) {
    this.type = type;
    this.filename = filename;
    this.body = body;
  }
}
const created = (body: unknown): Reply => [201, body];

/** Reads take no sign-in. A vault's activity, invoices and schedules are listed to anyone who knows its address, which is public on chain. */
const GET: [RegExp, Handler][] = [
  [/^\/health\/live$/, async () => ok({ live: true })],
  [/^\/version$/, async () => ok(version)],
  [
    /^\/chains$/,
    async () =>
      ok(
        Object.values(EVM_CHAINS).map((chain) => ({
          key: chain.key,
          name: chain.name,
          domain: chain.domain,
          chainId: chain.chainId,
          rpcUrl: chain.rpcUrl,
          usdc: chain.usdc,
          explorer: chain.explorer,
          gas: gasCurrency(chain),
          gasFaucet: chain.gasFaucet,
          payout: chain.proof.payout !== null,
          income: chain.proof.income !== null,
          evidence: chain.proof,
        })),
      ),
  ],
  [
    /^\/health(?:\/ready)?$/,
    async () => {
      const reading = await cachedReadiness();
      return [reading.ready ? 200 : 503, reading];
    },
  ],
  [/^\/status$/, async () => ok(await status())],
  [/^\/relay\/new-account$/, async (_, request) => ok(await newAccount(clientOf(request, TRUST_PROXY)))],
  [new RegExp(`^/quotes/(${UUID})$`), async ([id]) => ok(await getQuote(sql, id!))],
  [
    new RegExp(`^/receipts/(${UUID})$`),
    async ([id]) => {
      const receipt = await receiptById(id!);
      return receipt ? ok(receipt) : [404, { error: "not found" }];
    },
  ],
  [new RegExp(`^/vaults/(${CONTRACT})$`), async ([vault]) => ok(await cachedPosition(vault!))],
  [new RegExp(`^/vaults/(${CONTRACT})/activity$`), async ([vault]) => ok(await readActivity(sql, vault!))],
  [new RegExp(`^/vaults/(${CONTRACT})/invoices$`), async ([vault]) => ok(await vaultInvoices(sql, chain, vault!))],
  [
    new RegExp(`^/vaults/(${CONTRACT})/invoices\\.csv$`),
    async ([vault]) => ok(new Download("text/csv; charset=utf-8", `veltrin-invoices-${vault!.slice(0, 8)}.csv`, invoicesCsv(await vaultInvoices(sql, chain, vault!), checkoutUrl))),
  ],
  [
    new RegExp(`^/invoices/(${UUID})\\.pdf$`),
    async ([id]) => ok(new Download("application/pdf", `veltrin-invoice-${id!.slice(0, 8)}.pdf`, await invoicePdf(await printableInvoice(sql, chain, id!), checkoutUrl(id!)))),
  ],
  [new RegExp(`^/vaults/(${CONTRACT})/schedules$`), async ([vault]) => ok(await vaultSchedules(sql, vault!))],
  [new RegExp(`^/vaults/(${CONTRACT})/repay-rule$`), async ([vault]) => ok(await getRepayRule(sql, scheduler, vault!))],
  [new RegExp(`^/schedules/(${UUID})$`), async ([id]) => ok(await getSchedule(sql, id!))],
  [new RegExp(`^/accounts/(${ACCOUNT}|${CONTRACT})/vault$`), async ([account]) => ok(await vaultFor(chain, account!))],
  [new RegExp(`^/accounts/(${CONTRACT})/rules$`), async ([account]) => ok(await accountRules(chain, account!))],
  [new RegExp(`^/accounts/(${CONTRACT})/birth$`), async ([account]) => ok(await accountBirth(sql, account!))],
  [new RegExp(`^/accounts/(${CONTRACT})/starter$`), async ([account]) => ok(starter ? await starter.status(account!) : starterOff())],
  [new RegExp(`^/invoices/(${UUID})$`), async ([id]) => ok(await getInvoice(sql, chain, id!))],
  [
    new RegExp(`^/invoices/(${UUID})/checkout$`),
    async ([id], request) => ok(await checkout(sql, chain, id!, new URL(request.url ?? "/", "http://api").searchParams.get("from") ?? undefined)),
  ],
];

/** Whether a new passkey account would be paid for now, asked before the passkey prompt. */
async function newAccount(client: string): Promise<{ sponsored: boolean; reason: string | null }> {
  const reason = feeRelay ? await feeRelay.newAccountRefusal(client) : RELAY_OFF;
  return { sponsored: reason === null, reason };
}

const POST: [RegExp, Handler][] = [
  [/^\/quotes$/, async (_, request) => created(await createQuote(sql, chain, await readJson(request)))],
  [new RegExp(`^/quotes/(${UUID})/transaction$`), async ([id], request) => created(await prepareTransaction(sql, chain, id!, await readJson(request)))],
  [/^\/payments$/, async (_, request) => [202, await submitPayment(sql, chain, await readJson(request))]],
  [/^\/schedules$/, async (_, request) => created(await createSchedule(sql, chain, await readJson(request), Date.now(), scheduleRules))],
  [new RegExp(`^/schedules/(${UUID})/confirm$`), async ([id], request) => ok(await confirmSchedule(sql, chain, id!, await readJson(request), Date.now(), scheduleRules))],
  [new RegExp(`^/schedules/(${UUID})/cancel$`), async ([id]) => created(await askToCancelSchedule(sql, chain, id!, Date.now(), scheduleRules))],
  [new RegExp(`^/schedules/(${UUID})/cancel/confirm$`), async ([id], request) => ok(await cancelSchedule(sql, chain, id!, await readJson(request), Date.now(), scheduleRules))],
  [new RegExp(`^/vaults/(${CONTRACT})/repay-rule$`), async ([vault], request) => created(await askForAutomaticRepayment(sql, chain, scheduler, vault!, await readJson(request)))],
  [
    new RegExp(`^/vaults/(${CONTRACT})/repay-rule/(${UUID})/confirm$`),
    async ([vault, id], request) => ok(await confirmAutomaticRepayment(sql, chain, scheduler, vault!, id!, await readJson(request))),
  ],
  [new RegExp(`^/vaults/(${CONTRACT})/repay-rule/remove$`), async ([vault]) => created(await askToRemoveAutomaticRepayment(sql, chain, vault!))],
  [new RegExp(`^/vaults/(${CONTRACT})/repay-rule/(${UUID})/removed$`), async ([vault, id]) => ok(await confirmAutomaticRepaymentRemoved(sql, chain, vault!, id!))],
  [new RegExp(`^/vaults/(${CONTRACT})/transactions$`), async ([vault], request) => created(await prepareAction(chain, prepared, vault!, readAction(await readJson(request))))],
  [new RegExp(`^/accounts/(${ACCOUNT}|${CONTRACT})/vault$`), async ([account]) => created(await prepareDeploy(chain, prepared, account!))],
  [new RegExp(`^/accounts/(${CONTRACT})/recovery-rule$`), async ([account], request) => created(await prepareRecoveryRule(chain, account!, await readJson(request)))],
  [new RegExp(`^/accounts/(${CONTRACT})/passkeys$`), async ([account], request) => created(await prepareNewPasskey(chain, account!, await readJson(request)))],
  [new RegExp(`^/accounts/(${CONTRACT})/passkeys/separate$`), async ([account]) => created(await prepareSeparation(chain, account!))],
  [new RegExp(`^/accounts/(${CONTRACT})/rules/(\\d{1,9})/remove$`), async ([account, rule]) => created(await prepareRuleRemoval(chain, account!, Number(rule)))],
  [
    new RegExp(`^/accounts/(${CONTRACT})/starter$`),
    async ([account], request) => {
      if (!starter || !feeRelay) throw new RequestError(503, "Veltrin isn't sending starter XLM on this server. Send testnet XLM to your account from any wallet instead");
      const wait = relays.take(clientOf(request, TRUST_PROXY));
      if (wait > 0) throw new RequestError(429, `too many requests for Veltrin's fee account. Try again in ${wait} seconds`);
      // An account whose deployment the network answered late counts as the relay's once that's settled.
      await feeRelay.resolve();
      return ok(await starter.send(account!));
    },
  ],
  [
    /^\/transactions$/,
    async (_, request) => {
      const sent = await relay(chain, prepared, await readJson(request));
      positions.clear();
      return ok(sent);
    },
  ],
  [
    /^\/relay$/,
    async (_, request) => {
      if (!feeRelay) throw new RequestError(503, RELAY_OFF);
      const wait = relays.take(clientOf(request, TRUST_PROXY));
      if (wait > 0) throw new RequestError(429, `too many sponsored transactions. Try again in ${wait} seconds`);
      return ok(await feeRelay.relay(await readJson(request), clientOf(request, TRUST_PROXY)));
    },
  ],
  [/^\/invoices$/, async (_, request) => created(await createInvoice(sql, chain, prepared, await readJson(request)))],
  [new RegExp(`^/invoices/(${UUID})/open$`), async ([id]) => created(await openInvoice(sql, chain, prepared, id!))],
  [new RegExp(`^/invoices/(${UUID})/payments$`), async ([id], request) => [202, await reportPayment(sql, chain, id!, await readJson(request))]],
  [new RegExp(`^/invoices/(${UUID})/demo-payment$`), async ([id]) => [202, await demoPayment(sql, chain, demoPayer, id!)]],
];

/** Contract results can hold i128 values, which JSON has no number for. */
const json = (body: unknown) => JSON.stringify(body, (_, value) => (typeof value === "bigint" ? value.toString() : value));

function send(response: ServerResponse, status: number, body: unknown): void {
  if (body instanceof Download) {
    response.writeHead(status, { "content-type": body.type, "content-disposition": `attachment; filename="${body.filename}"`, "cache-control": "no-store" });
    response.end(body.body);
    return;
  }
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(json(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new RequestError(415, "send JSON");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, "the body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "the body is not valid JSON");
  }
}

function allowOrigin(request: IncomingMessage, response: ServerResponse): void {
  const origin = request.headers.origin;
  response.setHeader("vary", "origin");
  if (origin && WEB_ORIGINS.has(origin)) {
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    response.setHeader("access-control-allow-headers", "content-type, x-client-name, x-client-version");
    response.setHeader("access-control-max-age", "600");
  }
}

async function route(routes: [RegExp, Handler][], path: string, request: IncomingMessage): Promise<Reply> {
  for (const [pattern, handler] of routes) {
    const match = pattern.exec(path);
    if (match) return handler(match.slice(1), request);
  }
  return [404, { error: "not found" }];
}

/** Any assistant may call the MCP server from anywhere, so it answers every origin, under its own allowance. */
async function mcp(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-methods", "POST, OPTIONS");
  response.setHeader("access-control-allow-headers", "content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id");
  response.setHeader("access-control-expose-headers", "mcp-session-id, mcp-protocol-version");
  if (request.method === "OPTIONS") {
    response.writeHead(204);
    return void response.end();
  }
  const wait = mcpCalls.take(clientOf(request, TRUST_PROXY));
  if (wait > 0) {
    response.setHeader("retry-after", String(wait));
    return rpcError(response, 429, -32000, `too many requests. Try again in ${wait} seconds`);
  }
  let body: unknown;
  if (request.method === "POST") {
    try {
      body = await readJson(request);
    } catch (error) {
      if (error instanceof RequestError) return rpcError(response, error.status, error.status === 400 ? -32700 : -32600, error.message);
      throw error;
    }
  }
  await handleMcp(request, response, body, mcpSources);
}

const server = createServer(async (request, response) => {
  const path = (request.url ?? "/").split("?")[0]!;
  if (path === "/mcp") {
    return mcp(request, response).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) rpcError(response, 500, -32603, "internal error");
    });
  }
  allowOrigin(request, response);
  try {
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      return response.end();
    }
    const limiter = request.method === "GET" ? gets : request.method === "POST" ? posts : undefined;
    if (!limiter) return send(response, 405, { error: "method not allowed" });
    const wait = limiter.take(clientOf(request, TRUST_PROXY));
    if (wait > 0) {
      response.setHeader("retry-after", String(wait));
      return send(response, 429, { error: `too many requests. Try again in ${wait} seconds` });
    }
    return send(response, ...(await route(request.method === "GET" ? GET : POST, path, request)));
  } catch (error) {
    if (error instanceof RequestError) return send(response, error.status, { error: error.message });
    if (isPreflightBusy(error)) {
      response.setHeader("retry-after", "5");
      return send(response, 503, { error: "Stellar's RPC is busy. Try again in a few seconds" });
    }
    console.error(error);
    send(response, 500, { error: "internal error" });
  }
});

server.listen(PORT, () => console.log(`api listening on ${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void sql.end()));
}
