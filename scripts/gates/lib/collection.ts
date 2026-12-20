import { createHash } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { assert } from "./evidence.ts";
import { arg, invoke, type Receipt } from "./stellar.ts";

export interface Split {
  repaid: bigint;
  reserved: bigint;
  released: bigint;
}

export const invoiceId = (label: string): Uint8Array => createHash("sha256").update(label).digest();

export async function openCollection(owner: Keypair, vault: string, invoice: Uint8Array) {
  const receipt = await invoke(owner, { contract: vault, method: "open_collection", args: [arg.bytes(invoice)] });
  assert(receipt.status === "SUCCESS", `${receipt.hash} failed`);
  return { receipt, address: receipt.result as string };
}

export async function allocate(caller: Keypair, vault: string, invoice: Uint8Array) {
  const receipt = await invoke(caller, { contract: vault, method: "allocate", args: [arg.bytes(invoice)] });
  assert(receipt.status === "SUCCESS", `${receipt.hash} failed`);
  return { receipt, split: receipt.result as Split };
}

/** What the pool itself reported as repaid, from its own event. */
export function poolRepayment(receipt: Receipt, pool: string) {
  const event = receipt.events.find(({ contract, topics }) => contract === pool && topics[0] === "repay");
  assert(event !== undefined, "the pool emitted no repay event");
  const [amount, sharesBurned] = event.data as [bigint, bigint];
  return { amount, sharesBurned };
}
