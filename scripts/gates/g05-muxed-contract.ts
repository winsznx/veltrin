/** G0.5: pays a W address from a second account and reads the mux ID back from the token event. */
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { arg, invoke, server, summarize } from "@veltrin/chains/stellar";
import { balanceOf } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const MUX_ID = 20_261_220_001n;
const AMOUNT = 1_0000000n;
const CONTRACT_ID_BYTES = 32;

function encodeW(contract: string, id: bigint): string {
  const payload = Buffer.alloc(CONTRACT_ID_BYTES + 8);
  payload.set(StrKey.decodeContract(contract));
  payload.writeBigUInt64BE(id, CONTRACT_ID_BYTES);
  return StrKey.encodeMuxedContract(payload);
}

function decodeW(address: string) {
  const payload = Buffer.from(StrKey.decodeMuxedContract(address));
  return {
    contract: StrKey.encodeContract(payload.subarray(0, CONTRACT_ID_BYTES)),
    id: payload.readBigUInt64BE(CONTRACT_ID_BYTES),
  };
}

const payer = Keypair.fromSecret(requireEnv("STRANGER_SECRET"));
const vault = requireEnv("VAULT_ID");

const address = encodeW(vault, MUX_ID);
const decoded = decodeW(address);
assert(decoded.contract === vault && decoded.id === MUX_ID, "W address did not survive a round trip");

const before = await balanceOf(payer, STELLAR.usdc, vault);
const transfer = await invoke(payer, {
  contract: STELLAR.usdc,
  method: "transfer",
  args: [arg.address(payer.publicKey()), arg.address(address), arg.i128(AMOUNT)],
});
assert(transfer.status === "SUCCESS", `${transfer.hash} failed`);
const received = (await balanceOf(payer, STELLAR.usdc, vault)) - before;
assert(received === AMOUNT, "the contract behind the W address was not credited");

// Read the event the way an indexer would, from the chain and not from the submission response.
const { events } = await server.getEvents({
  startLedger: transfer.ledger,
  filters: [{ type: "contract", contractIds: [STELLAR.usdc] }],
  limit: 1000,
});
assert(events.some((event) => event.txHash === transfer.hash), "the indexer view is missing the transfer");
const event = transfer.events.find(({ contract }) => contract === STELLAR.usdc);
assert(event !== undefined, "the transfer emitted no token event");
const data = event.data as { amount: bigint; to_muxed_id: bigint };
assert(BigInt(data.to_muxed_id) === MUX_ID, "the event does not carry the mux ID");

await record("G0.5", {
  vault,
  address,
  muxId: MUX_ID,
  payer: payer.publicKey(),
  transfer: summarize(transfer),
  received,
  event,
});
