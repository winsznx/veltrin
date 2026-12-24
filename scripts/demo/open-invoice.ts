/**
 * Creates an invoice on the demo vault through a running API and opens its address with the owner's
 * key, so the payer's checkout and the demo payer can be shown with real data.
 *
 *   VELTRIN_API=https://api.example pnpm gate scripts/demo/open-invoice.ts "Design review" 2.50
 */
import { Keypair } from "@stellar/stellar-sdk";
import { requireEnv } from "@veltrin/chains/util";
import { sign } from "../gates/lib/api.ts";

const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const vault = requireEnv("VAULT_ID");
const [title = "Design review", amount = "2.50"] = process.argv.slice(2);

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${api}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const reply: unknown = await response.json();
  if (!response.ok) throw new Error(`POST ${path} answered ${response.status}: ${JSON.stringify(reply)}`);
  return reply as T;
}

const due = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
const { invoice, open } = await post<{ invoice: { id: string }; open: { transaction: string; signer: string } }>("/invoices", { vault, title, amount, dueOn: due });
if (open.signer !== owner.publicKey()) throw new Error(`the invoice must be opened by ${open.signer}, not this key`);
const opened = await post<{ hash: string; confirmed: boolean }>("/transactions", { transaction: sign(open.transaction, owner) });
console.log(JSON.stringify({ invoice: invoice.id, opened: opened.hash, confirmed: opened.confirmed }, null, 2));
