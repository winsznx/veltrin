import { Address, BASE_FEE, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";
import { server, submit, type Receipt } from "./stellar.ts";
import { whilePreflightBusy } from "./util.ts";

const VALID_FOR_SECONDS = 60;

export interface RentEntry {
  label: string;
  key: xdr.LedgerKey;
}

export const instanceEntry = (label: string, contract: string): RentEntry => ({
  label,
  key: xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  ),
});

export const codeEntry = (label: string, wasmHash: string): RentEntry => ({
  label,
  key: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") })),
});

/** The last ledger each entry stays live through, or null if the network has no such entry. */
export async function liveUntil(entries: RentEntry[]): Promise<(number | null)[]> {
  const { entries: found } = await server.getLedgerEntries(...entries.map(({ key }) => key));
  const byKey = new Map(found.map((entry) => [entry.key.toXDR("base64"), entry.liveUntilLedgerSeq ?? null]));
  return entries.map(({ key }) => byKey.get(key.toXDR("base64")) ?? null);
}

/** Extends every entry to live `ledgers` past the current ledger, paid by `signer`. Anyone may pay rent. */
export async function extendTo(signer: Keypair, entries: RentEntry[], ledgers: number): Promise<Receipt> {
  const account = await server.getAccount(signer.publicKey());
  const unprepared = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo: ledgers }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(entries.map(({ key }) => key)).build())
    .setTimeout(VALID_FOR_SECONDS)
    .build();
  const prepared = await whilePreflightBusy(() => server.prepareTransaction(unprepared));
  prepared.sign(signer);
  return submit(prepared);
}
