import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { sleep } from "./evidence.ts";
import { STELLAR } from "./network.ts";

export const server = new rpc.Server(STELLAR.rpcUrl);

const POLL_MS = 500;
const VALID_FOR_SECONDS = 60;

export interface Call {
  contract: string;
  method: string;
  args?: xdr.ScVal[];
}

export interface Receipt {
  hash: string;
  status: string;
  ledger: number;
  feeStroops: bigint;
  instructions: number;
  confirmMs: number;
  result: unknown;
  events: { contract: string; topics: unknown[]; data: unknown }[];
}

export const arg = {
  address: (value: string) => nativeToScVal(value, { type: "address" }),
  i128: (value: bigint) => nativeToScVal(value, { type: "i128" }),
  u32: (value: number) => nativeToScVal(value, { type: "u32" }),
  bytes: (value: Uint8Array) => xdr.ScVal.scvBytes(value),
  bool: (value: boolean) => xdr.ScVal.scvBool(value),
  /** Contract structs are maps whose symbol keys are in sorted order. */
  struct: (fields: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key]! })),
    ),
};

async function build(source: string, call: Call) {
  const account = await server.getAccount(source);
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(new Contract(call.contract).call(call.method, ...(call.args ?? [])))
    .setTimeout(VALID_FOR_SECONDS)
    .build();
}

export async function simulate(source: string, call: Call) {
  const simulation = await server.simulateTransaction(await build(source, call));
  if (rpc.Api.isSimulationError(simulation)) throw new Error(`${call.method}: ${simulation.error}`);
  return simulation;
}

export async function read<T>(source: string, call: Call): Promise<T> {
  const { result } = await simulate(source, call);
  if (!result) throw new Error(`${call.method} returned nothing`);
  return scValToNative(result.retval) as T;
}

export async function invoke(signer: Keypair, call: Call): Promise<Receipt> {
  const transaction = await build(signer.publicKey(), call);
  const prepared = await server.prepareTransaction(transaction);
  prepared.sign(signer);
  return submit(prepared);
}

/**
 * Submits `call` using the resources and authorization that `rehearsal` simulated.
 * Simulation refuses a call that would fail, so this is how a failure reaches the ledger.
 */
export async function invokeUnchecked(signer: Keypair, call: Call, rehearsal: Call): Promise<Receipt> {
  const { transactionData, minResourceFee } = await simulate(signer.publicKey(), rehearsal);
  const invocation = new xdr.InvokeContractArgs({
    contractAddress: new Address(call.contract).toScAddress(),
    functionName: call.method,
    args: call.args ?? [],
  });
  const account = await server.getAccount(signer.publicKey());
  const transaction = new TransactionBuilder(account, {
    fee: (BigInt(minResourceFee) + BigInt(BASE_FEE)).toString(),
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(invocation),
        auth: [
          new xdr.SorobanAuthorizationEntry({
            credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
            rootInvocation: new xdr.SorobanAuthorizedInvocation({
              function:
                xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation),
              subInvocations: [],
            }),
          }),
        ],
      }),
    )
    .setSorobanData(transactionData.build())
    .setTimeout(VALID_FOR_SECONDS)
    .build();
  transaction.sign(signer);
  return submit(transaction);
}

type Submittable = Parameters<typeof server.sendTransaction>[0];

export async function submit(transaction: Submittable): Promise<Receipt> {
  const startedAt = performance.now();
  const sent = await server.sendTransaction(transaction);
  if (sent.status !== "PENDING") {
    throw new Error(`transaction ${sent.hash} was not accepted: ${sent.status} ${JSON.stringify(sent.errorResult)}`);
  }

  const deadline = startedAt + VALID_FOR_SECONDS * 1000;
  while (performance.now() < deadline) {
    const found = await server.getTransaction(sent.hash);
    if (found.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      await sleep(POLL_MS);
      continue;
    }
    return {
      hash: sent.hash,
      status: found.status,
      ledger: found.ledger,
      feeStroops: found.resultXdr.feeCharged,
      instructions: instructionsOf(found.envelopeXdr),
      confirmMs: Math.round(performance.now() - startedAt),
      result: "returnValue" in found && found.returnValue ? scValToNative(found.returnValue) : null,
      events: (found.events?.contractEventsXdr ?? []).flat().map(decodeEvent),
    };
  }
  throw new Error(`transaction ${sent.hash} is unresolved; query it before retrying`);
}

function instructionsOf(envelope: xdr.TransactionEnvelope): number {
  if (envelope.type !== "envelopeTypeTx") return 0;
  const ext = envelope.v1.tx.ext;
  return ext.type === "sorobanData" ? ext.sorobanData.resources.instructions : 0;
}

function decodeEvent(event: xdr.ContractEvent) {
  const { topics, data } = event.body.v0;
  return {
    contract: event.contractId ? StrKey.encodeContract(event.contractId.value) : "",
    topics: topics.map((topic) => scValToNative(topic)),
    data: scValToNative(data),
  };
}

/** The parts of a receipt worth keeping as evidence. */
export function summarize({ hash, status, ledger, feeStroops, instructions, confirmMs }: Receipt) {
  return { hash, status, ledger, feeStroops, instructions, confirmMs };
}
