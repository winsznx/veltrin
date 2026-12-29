import type { Keypair } from "@stellar/stellar-sdk";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { hexToBytes, type Hex } from "viem";
import { STELLAR } from "@veltrin/chains/network";
import { arg, lookUp, prepare, read, server, transactionEvents, type ContractEvent } from "@veltrin/chains/stellar";
import { balanceOf, toCctpUnits } from "@veltrin/chains/vault";
import type { Allocation, Allocator, Chain } from "./ports.ts";

const EVENT_PAGE = 100;

const hex = (bytes: unknown) => Buffer.from(bytes as Uint8Array).toString("hex");
const isNamed = (event: ContractEvent, contract: string, name: string) =>
  event.contract === contract && event.topics[0] === name;

export function stellarChain(keeper: Keypair): Chain {
  return {
    height: async () => BigInt((await server.getLatestLedger()).sequence),

    lookUp(tx, sentAfter, validUntil) {
      if (!validUntil) throw new Error("every Stellar transaction we track has an expiry");
      return lookUp(tx, sentAfter, validUntil);
    },

    isDelivered: ({ nonce }) =>
      read<boolean>(keeper.publicKey(), {
        contract: STELLAR.transmitter,
        method: "is_nonce_used",
        args: [arg.bytes(hexToBytes(nonce))],
      }),

    prepareMint: (message, attestation) =>
      prepare(keeper, {
        contract: STELLAR.forwarder,
        method: "mint_and_forward",
        args: [arg.bytes(hexToBytes(message as Hex)), arg.bytes(hexToBytes(attestation as Hex))],
      }),

    async readDelivery(tx, { nonce }) {
      const events = (await transactionEvents(tx))?.events ?? [];
      const received = events.findIndex(
        (event) => isNamed(event, STELLAR.transmitter, "message_received") && `0x${hex(event.topics[2])}` === nonce,
      );
      if (received < 0) return undefined;
      const forwarded = events.slice(received).find((event) => isNamed(event, STELLAR.forwarder, "mint_and_forward"));
      if (!forwarded) return undefined;
      const { forward_recipient, amount, token } = forwarded.data as {
        forward_recipient: string;
        amount: bigint;
        token: string;
      };
      return token === STELLAR.usdc ? { tx, recipient: forward_recipient, amount: toCctpUnits(amount) } : undefined;
    },
  };
}

type AllocatedData = Omit<Allocation, "tx">;

export function vaultAllocator(keeper: Keypair): Allocator {
  return {
    hasFunds: async (collection, atLeast = 1n) => (await balanceOf(keeper, STELLAR.usdc, collection)) >= atLeast,

    prepare: (vault, invoice) => prepare(keeper, { contract: vault, method: "allocate", args: [arg.bytes(invoice)] }),

    lookUp,

    async read(tx, invoice) {
      const events = (await transactionEvents(tx))?.events ?? [];
      const allocated = events.find(({ topics }) => topics[0] === "allocated" && hex(topics[1]) === hex(invoice));
      return allocated && { tx, ...(allocated.data as AllocatedData) };
    },

    async findByInvoice(vault, invoice, afterTx) {
      const mint = await transactionEvents(afterTx);
      if (!mint) return undefined;
      const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [vault] }];
      let page = await server.getEvents({ startLedger: mint.ledger, filters, limit: EVENT_PAGE });
      for (;;) {
        const match = page.events.find(({ topic }) => {
          const [name, id] = topic.map((value) => scValToNative(value));
          return name === "allocated" && hex(id) === hex(invoice);
        });
        if (match) return { tx: match.txHash, ...(scValToNative(match.value) as AllocatedData) };
        const { cursor } = page;
        page = await server.getEvents({ cursor, filters, limit: EVENT_PAGE });
        if (page.events.length === 0 && page.cursor === cursor) return undefined;
      }
    },
  };
}
