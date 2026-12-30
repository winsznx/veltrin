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

/**
 * The last ledger each entry stays live through, or null if the network has no such entry. One already
 * archived still answers, with a ledger that has passed.
 */
export async function liveUntil(entries: RentEntry[]): Promise<(number | null)[]> {
  const { entries: found } = await server.getLedgerEntries(...entries.map(({ key }) => key));
  const byKey = new Map(found.map((entry) => [entry.key.toXDR("base64"), entry.liveUntilLedgerSeq ?? null]));
  return entries.map(({ key }) => byKey.get(key.toXDR("base64")) ?? null);
}

/** What a rent transaction is given to work with: who pays for it, and the most they'll pay. */
export interface RentPayer {
  signer: Keypair;
  /** Stroops. A dearer transaction is refused before it's signed. Left out, any price is paid. */
  maxFee?: bigint;
}

async function payRent({ signer, maxFee }: RentPayer, operation: xdr.Operation, footprint: SorobanDataBuilder): Promise<Receipt> {
  const account = await server.getAccount(signer.publicKey());
  const unprepared = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(operation)
    .setSorobanData(footprint.build())
    .setTimeout(VALID_FOR_SECONDS)
    .build();
  const prepared = await whilePreflightBusy(() => server.prepareTransaction(unprepared));
  if (maxFee !== undefined && BigInt(prepared.fee) > maxFee) throw new Error(`the rent would cost ${prepared.fee} stroops, above the ${maxFee} allowed`);
  prepared.sign(signer);
  return submit(prepared);
}

/** Extends every entry to live `ledgers` past the current ledger. Anyone may pay rent. An archived entry has to be restored first. */
export const extendTo = (payer: RentPayer, entries: RentEntry[], ledgers: number): Promise<Receipt> =>
  payRent(payer, Operation.extendFootprintTtl({ extendTo: ledgers }), new SorobanDataBuilder().setReadOnly(entries.map(({ key }) => key)));

/** Brings archived entries back, live for the network's shortest term. Anyone may pay for it. */
export const restore = (payer: RentPayer, entries: RentEntry[]): Promise<Receipt> =>
  payRent(payer, Operation.restoreFootprint({}), new SorobanDataBuilder().setReadWrite(entries.map(({ key }) => key)));
