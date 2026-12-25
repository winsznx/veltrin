/**
 * Pays an invoice with a straight USDC transfer on Stellar and waits for the worker to sweep it.
 *
 * The owner creates and opens an invoice through the deployed API. The stranger account then sends
 * USDC to the invoice's address with Circle's token contract, the way any Stellar wallet sends to a
 * contract address. Nothing is reported to Veltrin. The gate waits until the deployed API calls the
 * invoice paid, which it does only once the production worker's sweep has applied the owner's rule,
 * and reads that sweep's Allocated event from the chain.
 *
 *   VELTRIN_API=https://api.veltrin.xyz pnpm gate scripts/gates/stellar-transfer.ts
 */
import { FeeBumpTransaction, Keypair, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import { invoiceKey } from "@veltrin/chains/addresses";
import { STELLAR } from "@veltrin/chains/network";
import { arg, invoke, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { sign } from "./lib/api.ts";
import { record } from "./lib/evidence.ts";
import { deployedVault, RUN } from "./lib/vault.ts";

/** What the invoice asks and what the stranger sends, as the API writes it and in Stellar units. */
const AMOUNT = "1.00";
const SENT = 1_0000000n;
const POLL_MS = 5_000;
/** The worker looks at invoice addresses once a minute. */
const TIMEOUT_MS = 10 * 60_000;

interface Invoice {
  id: string;
  collection: string;
  status: string;
  received: string;
  payments: unknown[];
}

const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("STRANGER_SECRET"));
const vault = await deployedVault();

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const reply = (await response.json()) as T & { error?: string };
  assert(response.ok, `${method} ${path} answered ${response.status}: ${reply.error ?? JSON.stringify(reply)}`);
  return reply;
}

const dueOn = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
const created = await call<{ invoice: Invoice; open: { transaction: string; signer: string } }>("POST", "/invoices", {
  vault,
  title: "Straight transfer on Stellar",
  amount: AMOUNT,
  dueOn,
});
assert(created.open.signer === owner.publicKey(), `the invoice must be opened by ${created.open.signer}`);
const opened = await call<{ hash: string; confirmed: boolean }>("POST", "/transactions", { transaction: sign(created.open.transaction, owner) });
assert(opened.confirmed, `opening the invoice's address in ${opened.hash} wasn't confirmed`);
const invoice = created.invoice;
const listed = await call<Invoice>("GET", `/invoices/${invoice.id}`);
assert(listed.status === "open", `the invoice is ${listed.status}, not open`);
console.log(`invoice ${invoice.id} open at ${invoice.collection}`);

const transfer = await invoke(stranger, {
  contract: STELLAR.usdc,
  method: "transfer",
  args: [arg.address(stranger.publicKey()), arg.address(invoice.collection), arg.i128(SENT)],
});
assert(transfer.status === "SUCCESS", `the transfer ${transfer.hash} failed`);
const sentAt = performance.now();
console.log(`sent ${SENT} units straight to ${invoice.collection} in ${transfer.hash}`);

let paid: Invoice | undefined;
while (!paid) {
  assert(performance.now() - sentAt < TIMEOUT_MS, `the invoice wasn't paid within ${TIMEOUT_MS / 1000} s`);
  await sleep(POLL_MS);
  const current = await call<Invoice>("GET", `/invoices/${invoice.id}`);
  if (current.status === "paid") paid = current;
}
const paidAfterMs = Math.round(performance.now() - sentAt);
console.log(`paid after ${paidAfterMs} ms, received ${paid.received}`);

const key = Buffer.from(invoiceKey(invoice.id)).toString("hex");
const { events } = await new rpc.Server(STELLAR.rpcUrl).getEvents({
  startLedger: transfer.ledger,
  filters: [{ type: "contract", contractIds: [vault] }],
  limit: 100,
});
const sweep = events.find((event) => {
  const [name, topic] = event.topic.map((value) => scValToNative(value) as unknown);
  return name === "allocated" && topic instanceof Uint8Array && Buffer.from(topic).toString("hex") === key;
});
assert(sweep !== undefined, `no Allocated event for invoice ${invoice.id} since ledger ${transfer.ledger}`);
const split = scValToNative(sweep.value) as Record<string, bigint>;
assert(split.received === SENT, `the sweep moved ${split.received}, not the ${SENT} sent`);
const sweptBy = await new rpc.Server(STELLAR.rpcUrl).getTransaction(sweep.txHash);
assert(sweptBy.status === rpc.Api.GetTransactionStatus.SUCCESS, `the sweep ${sweep.txHash} didn't succeed`);
const envelope = TransactionBuilder.fromXDR(sweptBy.envelopeXdr, STELLAR.passphrase);
const sweptFrom = envelope instanceof FeeBumpTransaction ? envelope.innerTransaction.source : envelope.source;
console.log(`swept in ${sweep.txHash}`);

await record(
  `stellar-transfer-${RUN}`,
  {
    vault,
    api,
    meaning:
      "An invoice paid by a plain USDC transfer on Stellar, with no checkout and nothing reported to Veltrin. The production worker found the USDC at the invoice's address and swept it with `allocate`, which applied the owner's rule. `paidAfterMs` counts from the transfer landing to the deployed API calling the invoice paid.",
    invoice: { id: invoice.id, amount: AMOUNT, collection: invoice.collection, key, opened },
    transfer: {
      ...summarize(transfer),
      from: stranger.publicKey(),
      to: invoice.collection,
      token: STELLAR.usdc,
      amount: SENT,
      url: `https://stellar.expert/explorer/testnet/tx/${transfer.hash}`,
    },
    sweep: {
      hash: sweep.txHash,
      ledger: sweep.ledger,
      signer: sweptFrom,
      split,
      url: `https://stellar.expert/explorer/testnet/tx/${sweep.txHash}`,
    },
    paid,
    paidAfterMs,
  },
  "payments",
);
