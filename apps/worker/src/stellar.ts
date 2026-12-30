import type { Keypair } from "@stellar/stellar-sdk";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { hexToBytes, type Hex } from "viem";
import { STELLAR } from "@veltrin/chains/network";
import { extendTo, instanceEntry, liveUntil, restore, type RentPayer } from "@veltrin/chains/rent";
import { arg, lookUp, prepare, read, server, transactionEvents, transactionPosition, type ContractEvent } from "@veltrin/chains/stellar";
import { balanceOf, toCctpUnits } from "@veltrin/chains/vault";
import { SPLIT_BLOCKED } from "@veltrin/domain/transfer";
import type { Rent } from "./keep-alive.ts";
import { RuleBlocked, type Allocation, type Allocator, type Chain } from "./ports.ts";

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
      const landed = await transactionEvents(tx);
      if (!landed) return undefined;
      const { events, position } = landed;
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
      return token === STELLAR.usdc ? { tx, recipient: forward_recipient, amount: toCctpUnits(amount), position } : undefined;
    },
  };
}

/** The vault's own error codes for a rule that isn't there or is paused. */
const RULE_ERRORS = new Map<string, string>([
  ["3", SPLIT_BLOCKED.unset],
  ["4", SPLIT_BLOCKED.paused],
]);

/** Why the owner has to act before `allocate` can work, read from what its simulation answered, if that's why it failed. */
export function ruleBlock(simulationError: string): string | undefined {
  const [, code] = /^HostError: Error\(Contract, #(\d+)\)/.exec(simulationError) ?? [];
  return code && RULE_ERRORS.get(code);
}

type AllocatedData = Omit<Allocation, "tx" | "position" | "recovered">;

/** What an event of a vault says left an invoice's address, or nothing if it isn't about that. */
export function emptied(topics: unknown[], data: unknown, invoice: Uint8Array): Omit<Allocation, "tx"> | undefined {
  const [name, id, asset] = topics;
  if (name === "allocated" && hex(id) === hex(invoice)) return data as AllocatedData;
  if (name !== "recovered" || hex(id) !== hex(invoice) || asset !== STELLAR.usdc) return undefined;
  const { amount } = data as { amount: bigint };
  return { received: amount, repaid: 0n, reserved: 0n, released: amount, recovered: true };
}

const positionOf = ({ ledger, transactionIndex }: rpc.Api.EventResponse): bigint => transactionPosition(ledger, transactionIndex);

export function vaultAllocator(keeper: Keypair): Allocator {
  return {
    hasFunds: async (collection, atLeast = 1n) => (await balanceOf(keeper, STELLAR.usdc, collection)) >= atLeast,

    async prepare(vault, invoice) {
      try {
        return await prepare(keeper, { contract: vault, method: "allocate", args: [arg.bytes(invoice)] });
      } catch (error) {
        const reason = error instanceof Error ? ruleBlock(error.message) : undefined;
        throw reason ? new RuleBlocked(reason) : error;
      }
    },

    lookUp,

    async read(tx, invoice) {
      const landed = await transactionEvents(tx);
      for (const { topics, data } of landed?.events ?? []) {
        const left = emptied(topics, data, invoice);
        if (landed && left) return { tx, position: landed.position, ...left };
      }
      return undefined;
    },

    async findByInvoice(vault, invoice, afterTx) {
      const mint = await transactionEvents(afterTx);
      if (!mint) return undefined;
      const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [vault] }];
      let page = await server.getEvents({ startLedger: mint.ledger, filters, limit: EVENT_PAGE });
      for (;;) {
        for (const event of page.events) {
          if (positionOf(event) <= mint.position) continue;
          const left = emptied(event.topic.map((value) => scValToNative(value)), scValToNative(event.value), invoice);
          if (left) return { tx: event.txHash, position: positionOf(event), ...left };
        }
        const { cursor } = page;
        page = await server.getEvents({ cursor, filters, limit: EVENT_PAGE });
        if (page.events.length === 0 && page.cursor === cursor) return undefined;
      }
    },
  };
}

/** The most one rent transaction may cost the keeper, in stroops: 2 XLM. An instance costs about 0.1 XLM for its longest renewal. */
const MAX_RENT_FEE = 20_000_000n;

export function keeperRent(keeper: Keypair): Rent {
  const payer: RentPayer = { signer: keeper, maxFee: MAX_RENT_FEE };
  const instances = (contracts: string[]) => contracts.map((contract) => instanceEntry(contract, contract));
  const landed = async (paying: ReturnType<typeof restore>): Promise<void> => {
    const { hash, status } = await paying;
    if (status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`rent transaction ${hash} failed`);
  };
  return {
    ledger: async () => (await server.getLatestLedger()).sequence,
    liveUntil: (contracts) => liveUntil(instances(contracts)),
    restore: (contracts) => landed(restore(payer, instances(contracts))),
    extend: (contracts, ledgers) => landed(extendTo(payer, instances(contracts), ledgers)),
  };
}
