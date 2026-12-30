import { decodeMessage } from "@veltrin/chains/cctp";
import type { Transfer } from "@veltrin/store/transfers";
import type { Hex } from "viem";
import type { ChainPorts } from "./ports.ts";

export interface Audit {
  id: string;
  mismatches: string[];
  /** Transactions the node no longer remembers. Not evidence of a problem, and not proof either. */
  forgotten: string[];
}

/** Checks a finished transfer against the chains again, trusting nothing the worker saved. */
export async function audit(transfer: Transfer, ports: ChainPorts): Promise<Audit> {
  const { id, sourceDomain, destinationDomain, sourceTx, destinationTx, createdAt, sourceValidUntil } = transfer;
  const result: Audit = { id, mismatches: [], forgotten: [] };
  const expectEqual = (what: string, recorded: unknown, onChain: unknown) => {
    if (recorded !== onChain) result.mismatches.push(`${what}: recorded ${recorded}, chain says ${onChain}`);
  };

  const burn = await ports.chain(sourceDomain).lookUp(sourceTx, createdAt, sourceValidUntil);
  if (burn === "unknown") result.forgotten.push(sourceTx);
  else expectEqual("burn", "confirmed", burn);

  const message = decodeMessage(transfer.message as Hex);
  const destination = ports.chain(destinationDomain);
  expectEqual("nonce used", true, await destination.isDelivered(message));

  const delivery = await destination.readDelivery(destinationTx!, message);
  if (!delivery) result.forgotten.push(destinationTx!);
  else {
    expectEqual("recipient", transfer.recipient, delivery.recipient);
    expectEqual("delivered", transfer.delivered, delivery.amount);
  }

  if (transfer.invoice) {
    const found = await ports.allocator.read(transfer.allocationTx!, transfer.invoice);
    if (!found) result.forgotten.push(transfer.allocationTx!);
    else {
      const { tx: _, position: __, ...split } = found;
      for (const [part, amount] of Object.entries(split)) {
        expectEqual(part, transfer.allocation?.[part], amount.toString());
      }
      expectEqual("split total", found.received, found.repaid + found.reserved + found.released);
    }
  }
  return result;
}
