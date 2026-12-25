import { Address, rpc, scValToNative, xdr, type Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { failureCode, read, server } from "@veltrin/chains/stellar";
import type { Json, VaultEvent } from "@veltrin/store/chain-activity";
import { cursorLedger, type ChainHistory, type FailedCall } from "./follow.ts";

const EVENT_PAGE = 100;
const HORIZON_PAGE = 200;

/** A decoded contract value as JSON can hold it: integers as decimal strings and bytes as hex. */
export function plain(value: unknown): Json {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, plain(field)]));
  if (value === undefined) return null;
  return value as Json;
}

export interface HorizonTransaction {
  hash: string;
  successful: boolean;
  ledger: number;
  created_at: string;
  source_account: string;
  envelope_xdr: string;
  result_xdr: string;
  paging_token: string;
}

/** The vault call a failed transaction made, or nothing when it called no contract. */
export function failedCallOf(record: HorizonTransaction): FailedCall | undefined {
  if (record.successful) return undefined;
  const envelope = xdr.TransactionEnvelope.fromXDR(record.envelope_xdr, "base64");
  const tx = envelope.type === "envelopeTypeTxFeeBump" ? envelope.feeBump.tx.innerTx.v1.tx : envelope.type === "envelopeTypeTx" ? envelope.v1.tx : undefined;
  const operation = tx?.operations[0];
  if (operation?.body.type !== "invokeHostFunction") return undefined;
  const host = operation.body.invokeHostFunctionOp.hostFunction;
  if (host.type !== "hostFunctionTypeInvokeContract") return undefined;
  return {
    txHash: record.hash,
    signer: record.source_account,
    contract: Address.fromScAddress(host.invokeContract.contractAddress).toString(),
    call: String(host.invokeContract.functionName),
    result: failureCode(xdr.TransactionResult.fromXDR(record.result_xdr, "base64")),
    ledger: record.ledger,
    at: new Date(record.created_at),
  };
}

function toVaultEvent(vault: string, event: rpc.Api.EventResponse): VaultEvent {
  const topics = event.topic.map((topic) => plain(scValToNative(topic)));
  return {
    id: event.id,
    vault,
    ledger: event.ledger,
    txHash: event.txHash,
    name: String(topics[0]),
    topics,
    data: plain(scValToNative(event.value)),
    at: new Date(event.ledgerClosedAt),
  };
}

/**
 * Stellar testnet's RPC for vault events, and Horizon for failed calls, which publish none.
 * One getEvents call scans at most 10,000 ledgers, so a page with no events can still have more behind it.
 */
export function testnetHistory(reader: Keypair): ChainHistory {
  return {
    oldestLedger: async () => (await server.getHealth()).oldestLedger,

    async events(vault, from) {
      const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [vault] }];
      const page =
        "cursor" in from
          ? await server.getEvents({ cursor: from.cursor, filters, limit: EVENT_PAGE })
          : await server.getEvents({ startLedger: from.startLedger, filters, limit: EVENT_PAGE });
      return {
        items: page.events.map((event) => toVaultEvent(vault, event)),
        cursor: page.cursor,
        full: page.events.length === EVENT_PAGE || cursorLedger(page.cursor) < page.latestLedger,
      };
    },

    ownerOf: async (vault) => (await read<{ owner: string }>(reader.publicKey(), { contract: vault, method: "config" })).owner,

    async failedCalls(account, cursor) {
      const url = new URL(`/accounts/${account}/transactions`, STELLAR.horizonUrl);
      url.searchParams.set("include_failed", "true");
      url.searchParams.set("order", "asc");
      url.searchParams.set("limit", String(HORIZON_PAGE));
      if (cursor !== null) url.searchParams.set("cursor", cursor);
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (response.status === 404) return { items: [], cursor: cursor ?? "0", full: false };
      if (!response.ok) throw new Error(`Horizon answered ${response.status} for ${account}'s transactions`);
      const records = ((await response.json()) as { _embedded: { records: HorizonTransaction[] } })._embedded.records;
      return {
        items: records.flatMap((record) => failedCallOf(record) ?? []),
        cursor: records.at(-1)?.paging_token ?? cursor ?? "0",
        full: records.length === HORIZON_PAGE,
      };
    },
  };
}
