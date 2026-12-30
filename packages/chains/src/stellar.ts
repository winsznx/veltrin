import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { arg, type Call } from "./call.ts";
import { sleep, whileAccountMissing, whilePreflightBusy } from "./util.ts";
import { STELLAR } from "./network.ts";

class Server extends rpc.Server {
  /** Every `getAccount` goes through here, so an account the RPC briefly fails to find is looked up again before it counts as missing. */
  override getAccountEntry(address: string): Promise<xdr.AccountEntry> {
    return whileAccountMissing(() => super.getAccountEntry(address));
  }
}

export const server = new Server(STELLAR.rpcUrl, { timeout: 15_000 });

const POLL_MS = 500;
const VALID_FOR_SECONDS = 60;

export interface Receipt {
  hash: string;
  status: string;
  ledger: number;
  feeStroops: bigint;
  instructions: number;
  confirmMs: number;
  result: unknown;
  events: ContractEvent[];
}

export { arg, type Call };

async function build(source: string, call: Call) {
  const account = await server.getAccount(source);
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(new Contract(call.contract).call(call.method, ...(call.args ?? [])))
    .setTimeout(VALID_FOR_SECONDS)
    .build();
}

export async function simulate(source: string, call: Call) {
  const transaction = await build(source, call);
  const simulation = await whilePreflightBusy(() => server.simulateTransaction(transaction));
  if (rpc.Api.isSimulationError(simulation)) throw new Error(`${call.method}: ${simulation.error}`);
  return simulation;
}

export async function read<T>(source: string, call: Call): Promise<T> {
  const { result } = await simulate(source, call);
  if (!result) throw new Error(`${call.method} returned nothing`);
  return scValToNative(result.retval) as T;
}

export async function invoke(signer: Keypair, call: Call): Promise<Receipt> {
  return submit(await sign(signer, call));
}

async function sign(signer: Keypair, call: Call) {
  const unsigned = await build(signer.publicKey(), call);
  const prepared = await whilePreflightBusy(() => server.prepareTransaction(unsigned));
  prepared.sign(signer);
  return prepared;
}

export interface Unsigned {
  transaction: string;
  hash: string;
}

/** Builds and simulates `call` for `source` to sign in their own wallet, valid until `validUntil`. */
export function buildUnsigned(source: string, call: Call, validUntil: Date): Promise<Unsigned> {
  return buildUnsignedOperation(source, new Contract(call.contract).call(call.method, ...(call.args ?? [])), validUntil);
}

/** The same for any one operation, such as a contract deployment. Simulation throws if it would fail. */
export async function buildUnsignedOperation(source: string, operation: xdr.Operation, validUntil: Date): Promise<Unsigned> {
  const account = await server.getAccount(source);
  const unsigned = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(operation)
    .setTimebounds(0, Math.floor(validUntil.getTime() / 1000))
    .build();
  const prepared = await whilePreflightBusy(() => server.prepareTransaction(unsigned));
  return { transaction: prepared.toXDR(), hash: Buffer.from(prepared.hash()).toString("hex") };
}

/**
 * Every contract error code in a simulation's diagnostic events, first raised first. A refusal inside
 * a smart account's `__check_auth` reaches the caller only as an auth error, so its policy's own code
 * is found here.
 */
export function contractErrorCodes(events: readonly xdr.DiagnosticEvent[]): number[] {
  const codes: number[] = [];
  const walk = (value: xdr.ScVal): void => {
    if (value.type === "scvError" && value.error.type === "sceContract") codes.push(value.error.contractCode);
    else if (value.type === "scvVec") (value.vec ?? []).forEach(walk);
    else if (value.type === "scvMap") (value.map ?? []).forEach(({ key, val }) => [key, val].forEach(walk));
  };
  for (const { event } of events) {
    event.body.v0.topics.forEach(walk);
    walk(event.body.v0.data);
  }
  return [...new Set(codes)];
}

/**
 * What a simulated call does, from the entries it writes. Each address whose auth the network checked
 * and used has a nonce there, so `authorizedBy` leaves out an entry nobody asked for or verified.
 * `changes` is false when nonces are all it writes.
 */
export function effectOf(readWrite: readonly xdr.LedgerKey[]): { authorizedBy: string[]; changes: boolean } {
  const nonces = readWrite.flatMap((key) => (key.type === "contractData" && key.contractData.key.type === "scvLedgerKeyNonce" ? [key.contractData.contract] : []));
  return { authorizedBy: nonces.map((address) => Address.fromScAddress(address).toString()), changes: readWrite.length > nonces.length };
}

/**
 * `source`'s transaction for one host function and the auth entries its signers already signed,
 * simulated with exactly that auth enforced, so nothing is added on `source`'s authority. Returns
 * the simulation's error instead when the network would refuse it.
 */
export async function buildWithAuth(
  source: string,
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
): Promise<{ transaction: string; hash: string; fee: bigint; validUntil: Date; authorizedBy: string[]; changes: boolean } | { refused: string; codes: number[] }> {
  const account = await server.getAccount(source);
  const unsimulated = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(VALID_FOR_SECONDS)
    .build();
  const simulation = await whilePreflightBusy(() => server.simulateTransaction(unsimulated, undefined, "enforce"));
  if (rpc.Api.isSimulationError(simulation)) return { refused: simulation.error, codes: contractErrorCodes(simulation.events ?? []) };
  const assembled = rpc.assembleTransaction(unsimulated, simulation).build();
  const validUntil = new Date(Number(assembled.timeBounds?.maxTime ?? 0) * 1000);
  return {
    transaction: assembled.toXDR(),
    hash: Buffer.from(assembled.hash()).toString("hex"),
    fee: BigInt(assembled.fee),
    validUntil,
    ...effectOf(simulation.transactionData.getReadWrite()),
  };
}

/**
 * `call` as a host function with the auth entries its signers must sign, recorded by simulating
 * it from `source`, which must not be one of them. For a signer that is a contract, such as a smart
 * account, which signs auth entries instead of a transaction. Throws if it would fail.
 */
export function buildForSigners(source: string, call: Call): Promise<{ func: string; auth: string[] }> {
  return operationForSigners(source, new Contract(call.contract).call(call.method, ...(call.args ?? [])), call.method);
}

/** Like buildForSigners, for one operation of any kind, such as a contract's deployment. `label` names it in an error. */
export async function operationForSigners(source: string, operation: xdr.Operation, label: string): Promise<{ func: string; auth: string[] }> {
  const account = await server.getAccount(source);
  const transaction = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase }).addOperation(operation).setTimeout(VALID_FOR_SECONDS).build();
  const simulation = await whilePreflightBusy(() => server.simulateTransaction(transaction));
  if (rpc.Api.isSimulationError(simulation)) throw new Error(`${label}: ${simulation.error}`);
  const envelope = transaction.toEnvelope();
  const body = envelope.type === "envelopeTypeTx" ? envelope.v1.tx.operations[0]?.body : undefined;
  if (body?.type !== "invokeHostFunction") throw new Error(`${label} built no host function`);
  return { func: body.invokeHostFunctionOp.hostFunction.toXdr("base64"), auth: (simulation.result?.auth ?? []).map((entry) => entry.toXdr("base64")) };
}

/** Signs an envelope `signer` is the source of, sends it and waits for the ledger's verdict. */
export function signAndSubmit(envelope: string, signer: Keypair): Promise<Receipt> {
  const transaction = TransactionBuilder.fromXDR(envelope, STELLAR.passphrase);
  transaction.sign(signer);
  return submit(transaction);
}

/** An account's XLM balance in stroops. */
export async function xlmBalance(account: string): Promise<bigint> {
  const entry = await server.getAccountEntry(account);
  return BigInt(entry.balance);
}

/**
 * A transaction whose only job is to carry the owner's signature over `digest`. Like a SEP-10
 * challenge it has sequence number 0, which no account on the network can be at, so no one can
 * ever submit it. The API checks the signature and drops it.
 */
export function buildConsent(source: string, name: string, digest: Buffer, validUntil: Date): Unsigned {
  const unsent = new Account(source, "-1");
  const unsigned = new TransactionBuilder(unsent, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.manageData({ name, value: digest }))
    .setTimebounds(0, Math.floor(validUntil.getTime() / 1000))
    .build();
  return { transaction: unsigned.toXDR(), hash: Buffer.from(unsigned.hash()).toString("hex") };
}

/** The hash of a transaction envelope, or null if it isn't one. */
export function transactionHash(envelope: string): string | null {
  try {
    return Buffer.from(TransactionBuilder.fromXDR(envelope, STELLAR.passphrase).hash()).toString("hex");
  } catch {
    return null;
  }
}

/** When a transaction envelope's time bound ends, or null if it can't be read or has no end. */
export function transactionValidUntil(envelope: string): Date | null {
  let parsed;
  try {
    parsed = TransactionBuilder.fromXDR(envelope, STELLAR.passphrase);
  } catch {
    return null;
  }
  if ("innerTransaction" in parsed) return null;
  const maxTime = Number(parsed.timeBounds?.maxTime ?? 0);
  return maxTime > 0 ? new Date(maxTime * 1000) : null;
}

/** Sends a transaction someone else signed and waits for the ledger's verdict. */
export function sendSignedAndWait(envelope: string): Promise<Receipt> {
  return submit(TransactionBuilder.fromXDR(envelope, STELLAR.passphrase));
}

/** Whether a contract instance exists at `contract` now. */
export async function contractExists(contract: string): Promise<boolean> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const { entries } = await server.getLedgerEntries(key);
  return entries.length > 0;
}

/** A contract's instance storage as the ledger holds it, each key and value read as native. */
export async function contractStorage(contract: string): Promise<Map<unknown, unknown>> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const [entry] = (await server.getLedgerEntries(key)).entries;
  const value = entry?.val.type === "contractData" ? entry.val.contractData.val : undefined;
  if (value?.type !== "scvContractInstance") throw new Error(`${contract} has no instance entry`);
  return new Map((value.instance.storage ?? []).map((item) => [scValToNative(item.key), scValToNative(item.val)]));
}

/** The most keys one getLedgerEntries call takes. */
const KEYS_PER_READ = 200;

/** Whether each key is in the contract's persistent storage, in the keys' order. */
export async function persistentKeys(contract: string, keys: readonly xdr.ScVal[]): Promise<boolean[]> {
  const ledgerKeys = keys.map((key) =>
    xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent })),
  );
  const found = new Set<string>();
  for (let at = 0; at < ledgerKeys.length; at += KEYS_PER_READ) {
    const { entries } = await server.getLedgerEntries(...ledgerKeys.slice(at, at + KEYS_PER_READ));
    for (const { key } of entries) found.add(key.toXdr("base64"));
  }
  return ledgerKeys.map((key) => found.has(key.toXdr("base64")));
}

/** What an asset's contract runs, as contractCode names it: the network's own asset code, which has no wasm. */
export const STELLAR_ASSET = "stellar-asset";

/**
 * What contractCode answers for a contract whose code is a CAP-85 reference to an entry another contract
 * holds. That contract can point the entry at other code at any time, so the wasm behind it is never named.
 */
export const EXTERNAL_CODE = "external-reference";

/** What a contract runs, for good: the sha256 of its own wasm, STELLAR_ASSET for a Stellar asset's contract, or EXTERNAL_CODE. */
export async function contractCode(contract: string): Promise<string> {
  const { executable } = await server.getContractInstance(contract);
  switch (executable.type) {
    case "contractExecutableWasm":
      return executable.wasmHash.toString();
    case "contractExecutableStellarAsset":
      return STELLAR_ASSET;
    case "contractExecutableExternalRef":
      return EXTERNAL_CODE;
  }
}

/** The sha256 of the wasm a contract runs. Throws for a contract that has no wasm of its own. */
export async function contractWasm(contract: string): Promise<string> {
  const code = await contractCode(contract);
  if (code === STELLAR_ASSET || code === EXTERNAL_CODE) throw new Error(`${contract} runs no wasm of its own (${code})`);
  return code;
}

/** Why a signed transaction is not the one that was reviewed, or null if it is. */
export function verifySigned(envelope: string, expectedHash: string, signer: string): string | null {
  let parsed;
  try {
    parsed = TransactionBuilder.fromXDR(envelope, STELLAR.passphrase);
  } catch {
    return "the transaction could not be read";
  }
  if (!("operations" in parsed) || "innerTransaction" in parsed) return "a fee-bump transaction is not accepted";
  const hash = Buffer.from(parsed.hash());
  if (hash.toString("hex") !== expectedHash) return "the transaction differs from the one that was reviewed";
  const key = Keypair.fromPublicKey(signer);
  const signed = parsed.signatures.some(
    ({ hint, signature }) => Buffer.from(hint.value).equals(Buffer.from(key.signatureHint())) && key.verify(hash, Buffer.from(signature.value)),
  );
  return signed ? null : "the vault's owner did not sign it";
}

/** How long to wait between sends while the network answers TRY_AGAIN_LATER. */
const BUSY_RETRY_MS = 2_000;
/** Stop retrying this long before the transaction's own time bound. */
const BUSY_MARGIN_MS = 5_000;

/**
 * Sends a transaction someone else signed. While the network is too busy to take it, sends it
 * again until shortly before `validUntil`, since the same signed transaction stays valid till then.
 */
export async function sendSigned(envelope: string, validUntil?: Date, pause = sleep): Promise<void> {
  const transaction = TransactionBuilder.fromXDR(envelope, STELLAR.passphrase);
  for (;;) {
    const { status, errorResult } = await server.sendTransaction(transaction);
    const retryable = status === "TRY_AGAIN_LATER" && validUntil && Date.now() + BUSY_RETRY_MS + BUSY_MARGIN_MS < validUntil.getTime();
    if (retryable) {
      await pause(BUSY_RETRY_MS);
      continue;
    }
    if (status === "ERROR" || status === "TRY_AGAIN_LATER") {
      throw new SubmissionRejected(`the network did not accept it: ${errorResult?.result.type ?? status}`);
    }
    return;
  }
}

/** The network refused the transaction outright, so it cannot land later. */
export class SubmissionRejected extends Error {}

export interface Signed {
  hash: string;
  /** After this moment the network will not accept the transaction. */
  validUntil: Date;
  send(): Promise<void>;
}

/** Signs `call` without sending it, so its hash can be saved first. */
export async function prepare(signer: Keypair, call: Call): Promise<Signed> {
  const transaction = await sign(signer, call);
  return {
    hash: Buffer.from(transaction.hash()).toString("hex"),
    validUntil: new Date(Number(transaction.timeBounds!.maxTime) * 1000),
    async send() {
      const { status, errorResult } = await server.sendTransaction(transaction);
      if (status === "ERROR" || status === "TRY_AGAIN_LATER") {
        throw new SubmissionRejected(`${call.method} was not accepted: ${errorResult?.result.type ?? status}`);
      }
    },
  };
}

/** `expired` means it can no longer land. `unknown` means this node has forgotten that far back. */
export type Finding = "confirmed" | "failed" | "pending" | "expired" | "unknown";

/** Looks a transaction up by the network's own clock, so a lagging node never reports it as lost. */
export async function lookUp(hash: string, sentAfter: Date, validUntil: Date): Promise<Finding> {
  const found = await server.getTransaction(hash);
  if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return "confirmed";
  if (found.status === rpc.Api.GetTransactionStatus.FAILED) return "failed";
  const seconds = (moment: Date) => moment.getTime() / 1000;
  if (Number(found.latestLedgerCloseTime) <= seconds(validUntil)) return "pending";
  return Number(found.oldestLedgerCloseTime) < seconds(sentAfter) ? "expired" : "unknown";
}

/** The ledger's result code for a transaction that failed, such as invokeHostFunctionTrapped. */
export function failureCode(transaction: xdr.TransactionResult): string {
  const outcome = transaction.result.type === "txFeeBumpInnerFailed" ? transaction.result.innerResultPair.result.result : transaction.result;
  if (outcome.type !== "txFailed") return outcome.type;
  const operation = outcome.results[0];
  if (operation?.type !== "opInner") return operation?.type ?? "no operation";
  return operation.tr.type === "invokeHostFunction" ? operation.tr.invokeHostFunctionResult.type : operation.tr.type;
}

/** `call` as the host function a transaction carries, in base64 XDR. */
export const hostFunctionOf = ({ contract, method, args = [] }: Call): string =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args })).toXdr("base64");

/** The one host function a transaction ran, and what it returned, or null if the network doesn't show it succeeding. */
export async function landedCall(hash: string): Promise<{ func: string; returned: unknown } | null> {
  const found = await server.getTransaction(hash);
  if (found.status !== rpc.Api.GetTransactionStatus.SUCCESS || found.envelopeXdr.type !== "envelopeTypeTx") return null;
  const body = found.envelopeXdr.v1.tx.operations[0]?.body;
  if (body?.type !== "invokeHostFunction") return null;
  return { func: body.invokeHostFunctionOp.hostFunction.toXdr("base64"), returned: found.returnValue ? scValToNative(found.returnValue) : null };
}

export interface ContractEvent {
  contract: string;
  topics: unknown[];
  data: unknown;
}

/** A transaction's order id on the network, as SEP-35 packs it: the ledger, then the transaction's place in it. */
export const transactionPosition = (ledger: number, applicationOrder: number): bigint => (BigInt(ledger) << 32n) | (BigInt(applicationOrder) << 12n);

export async function transactionEvents(hash: string): Promise<{ ledger: number; position: bigint; events: ContractEvent[] } | undefined> {
  const found = await server.getTransaction(hash);
  if (found.status !== rpc.Api.GetTransactionStatus.SUCCESS) return undefined;
  return { ledger: found.ledger, position: transactionPosition(found.ledger, found.applicationOrder), events: found.events.contractEventsXdr.flat().map(decodeEvent) };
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

/**
 * It was sent, and no ledger was seen to include it. It may have landed already, and may still land
 * until its time bound passes, so it must be looked up before anything is sent in its place.
 */
export class Unconfirmed extends Error {}

/**
 * Sends a signed transaction and waits up to `waitMs` for the ledger's verdict. Throws
 * SubmissionRejected only when the network answered that it won't take it. Any other error may have
 * come after the network took it, so the wait goes on, and ends in Unconfirmed.
 */
export async function submit(transaction: Submittable, waitMs = VALID_FOR_SECONDS * 1000): Promise<Receipt> {
  const startedAt = performance.now();
  const hash = Buffer.from(transaction.hash()).toString("hex");
  let problem: unknown;
  const unanswered = (error: unknown): null => {
    problem = error;
    return null;
  };
  const sent = await server.sendTransaction(transaction).catch(unanswered);
  if (sent?.status === "ERROR" || sent?.status === "TRY_AGAIN_LATER") {
    throw new SubmissionRejected(`transaction ${hash} was not accepted: ${sent.errorResult?.result.type ?? sent.status}`);
  }

  const deadline = startedAt + waitMs;
  while (performance.now() < deadline) {
    const found = await server.getTransaction(hash).catch(unanswered);
    if (found === null || found.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      await sleep(POLL_MS);
      continue;
    }
    return {
      hash,
      status: found.status,
      ledger: found.ledger,
      feeStroops: found.resultXdr.feeCharged,
      instructions: instructionsOf(found.envelopeXdr),
      confirmMs: Math.round(performance.now() - startedAt),
      result: "returnValue" in found && found.returnValue ? scValToNative(found.returnValue) : null,
      events: (found.events?.contractEventsXdr ?? []).flat().map(decodeEvent),
    };
  }
  throw new Unconfirmed(`transaction ${hash} is unresolved; query it before retrying`, { cause: problem });
}

function instructionsOf(envelope: xdr.TransactionEnvelope): number {
  if (envelope.type !== "envelopeTypeTx") return 0;
  const ext = envelope.v1.tx.ext;
  return ext.type === "sorobanData" ? ext.sorobanData.resources.instructions : 0;
}

function decodeEvent(event: xdr.ContractEvent): ContractEvent {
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
