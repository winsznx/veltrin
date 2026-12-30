import { Address, rpc, xdr, type Keypair } from "@stellar/stellar-sdk";
import { isBeingLiquidated, readPool, readPositions } from "@veltrin/chains/blend";
import { readPrices } from "@veltrin/chains/feeds";
import { fastAllowance, forwardFee } from "@veltrin/chains/iris";
import { blendPool, type BlendPool, BROKEN_SALE_VAULT_WASM, COLLECTION_WASM, FIRST_COLLECTION_WASM, FIRST_VAULT_WASM, SALE_VAULT_WASM, SOROSWAP, STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { xlmUsdcMarket } from "@veltrin/chains/soroswap";
import {
  arg,
  buildConsent,
  buildForSigners,
  operationForSigners,
  buildWithAuth,
  buildUnsigned,
  buildUnsignedOperation,
  contractExists,
  contractCode,
  landedCall,
  read,
  sendSigned,
  sendSignedAndWait,
  signAndSubmit,
  server,
  transactionHash,
  transactionValidUntil,
  verifySigned,
  xlmBalance,
  type Call,
} from "@veltrin/chains/stellar";
import { deployVaultOperation, ownerCall } from "@veltrin/chains/owner";
import { invoicePayment, readCollectionBurn } from "@veltrin/chains/payment";
import { paymentCall } from "@veltrin/chains/vault";
import { policySchedule } from "@veltrin/chains/policy";
import { contextRules } from "@veltrin/chains/account-rules";
import { FINALITY } from "@veltrin/domain/finality";
import { accrueAll } from "@veltrin/domain/blend";
import type { Situation } from "@veltrin/domain/planner";
import { checkPrices, type PriceCheck } from "@veltrin/domain/prices";
import { RequestError, type PaymentChain, type VaultHoldings } from "./payments.ts";
import type { VaultChain } from "./vaults.ts";
import { Refused, type FeeRelayChain } from "./fee-relay.ts";
import type { InvoiceChain } from "./invoices.ts";
import type { RepayRuleChain } from "./repay-rules.ts";
import type { ScheduleRuleReads } from "./schedules.ts";
import type { AccountChain } from "./accounts.ts";
import type { StarterChain } from "./starter-funds.ts";

/** How far the Soroswap price may move against a sale between the quote and the ledger that runs it. */
const SALE_SLIPPAGE_BPS = 100;
/** The data entry name on a schedule's confirmation, shown by the wallet as the owner signs. */
const SCHEDULE_CONSENT = "veltrin schedule";

export interface VaultConfig {
  owner: string;
  pool: string;
  usdc: string;
  messenger: string;
  router?: string;
  /** The code the vault deploys each invoice address with. */
  collection_wasm: Uint8Array;
}

/** What `knownVault` reads about a contract, so it can be checked without a chain. */
export interface ContractReads {
  /** What `contract` runs, as contractCode names it. The RPC rejects with code 404 when there's no contract. */
  wasm(contract: string): Promise<string>;
  config(vault: string): Promise<VaultConfig>;
}

/**
 * Every vault code this API serves, the invoice-address code it was deployed with, and whether its
 * sale works. The other entry points are the same in all four, so an older vault can still be read,
 * funded, withdrawn from and paid out of.
 */
const VAULT_CODES = new Map<string, { collection: string; sale: boolean }>([
  [VAULT_WASM, { collection: COLLECTION_WASM, sale: true }],
  [SALE_VAULT_WASM, { collection: COLLECTION_WASM, sale: true }],
  [BROKEN_SALE_VAULT_WASM, { collection: COLLECTION_WASM, sale: false }],
  [FIRST_VAULT_WASM, { collection: FIRST_COLLECTION_WASM, sale: false }],
]);

const rpcCode = (reason: unknown): unknown => (typeof reason === "object" && reason !== null && "code" in reason ? reason.code : undefined);

/**
 * Refuses anything that isn't one of the vault builds this API knows, wired to the pool, USDC,
 * Circle and invoice-address code it expects. A vault whose code can't sell is served with no sale, so the planner refuses
 * any plan that needs one. The owner is whoever the vault's own config names, so only their
 * signature counts for it.
 */
export async function knownVault(vault: string, reads: ContractReads): Promise<{ config: VaultConfig; pool: BlendPool; sells: boolean }> {
  const [wasm, config] = await Promise.allSettled([reads.wasm(vault), reads.config(vault)]);
  if (wasm.status === "rejected") {
    if (rpcCode(wasm.reason) === 404) throw new RequestError(404, `there is no vault at ${vault}`);
    throw wasm.reason;
  }
  const code = VAULT_CODES.get(wasm.value);
  if (!code) throw new RequestError(422, `${vault} runs code this API doesn't know (wasm ${wasm.value})`);
  if (config.status === "rejected") throw config.reason;
  const { usdc, messenger, router, collection_wasm } = config.value;
  const pool = blendPool(config.value.pool);
  if (!pool || usdc !== STELLAR.usdc || messenger !== STELLAR.messenger) {
    throw new RequestError(422, `${vault} uses another pool, token or Circle messenger`);
  }
  if (Buffer.from(collection_wasm).toString("hex") !== code.collection) {
    throw new RequestError(422, `${vault} opens its invoice addresses with code this API doesn't know`);
  }
  return { config: config.value, pool, sells: code.sale && router === SOROSWAP.router };
}

/**
 * The owner of a vault the fee relay may pay for: one wired to nothing but contracts Veltrin uses or
 * used, its router included, so a sponsored call never runs code a stranger chose.
 */
export async function sponsoredOwner(vault: string, reads: ContractReads): Promise<string> {
  const { config } = await knownVault(vault, reads);
  if (config.router !== SOROSWAP.router) throw new RequestError(422, `${vault} sells through a router Veltrin doesn't use`);
  return config.owner;
}

/** A vault on a retired pool can still repay and withdraw. It borrows nothing new. */
export const RETIRED_POOL = "this vault's Blend pool is retired, so it lends nothing new. Repaying and withdrawing still work";

/** Blend refuses every request a vault submits while a liquidation auction is open on it. */
export const LIQUIDATING = "a liquidation is running on this vault, so the Blend pool refuses to lend to it, sell its XLM or take a repayment until it ends";

/** The price check as credit on `pool` sees it: a retired pool or a running liquidation blocks credit whatever the prices say. */
export function poolPriceCheck(pool: BlendPool, checked: PriceCheck, liquidating = false): PriceCheck {
  const own = [...(pool.retired ? [RETIRED_POOL] : []), ...(liquidating ? [LIQUIDATING] : [])];
  return own.length > 0 ? { ...checked, ok: false, blockers: [...own, ...checked.blockers] } : checked;
}

const contractReads = (reader: string): ContractReads => ({
  wasm: contractCode,
  config: (vault) => read<VaultConfig>(reader, { contract: vault, method: "config" }),
});

/** Circle's fees come from Circle, so a payment that needs one says so when it doesn't answer. Nothing else in the vault waits on it. */
async function fromCircle<T>(ask: Promise<T>): Promise<T> {
  try {
    return await ask;
  } catch (error) {
    console.error(error);
    throw new RequestError(503, "Circle isn't giving its fee for this payment right now, so it can't be priced. Try again in a minute. Nothing else in the vault depends on it");
  }
}

/** The market to sell XLM into, or why there is none now. A sale is one way to pay of five, so a pair that can't be read stops only that. */
async function saleFor(reader: string, sells: boolean): Promise<Pick<Situation, "sale" | "saleBlocker">> {
  if (!sells) return { sale: null };
  try {
    return { sale: { asset: STELLAR.xlm, market: await xlmUsdcMarket(reader), slippageBps: SALE_SLIPPAGE_BPS } };
  } catch (error) {
    console.error(error);
    return { sale: null, saleBlocker: "Soroswap's price for XLM can't be read right now" };
  }
}

/** Reads go through `reader`, any funded account. Nothing here signs. */
export function testnetChain(reader: string): PaymentChain & VaultChain & InvoiceChain & RepayRuleChain & ScheduleRuleReads & AccountChain {
  const reads = contractReads(reader);

  async function pricesFor(vault: string, pool: BlendPool) {
    const [reading, positions, liquidating] = await Promise.all([
      readPool(reader, pool.address),
      readPositions(reader, pool.address, vault),
      isBeingLiquidated(pool.address, vault),
    ]);
    const held = new Set([...Object.keys(positions.collateral), ...Object.keys(positions.liabilities)]);
    const assets = reading.pool.reserves
      .filter(({ asset, config: reserve }) => asset === STELLAR.usdc || held.has(String(reserve.index)))
      .map(({ asset }) => asset);
    const prices = poolPriceCheck(pool, checkPrices(await readPrices(reader, reading, assets, pool), reading.ledgerTime), liquidating);
    return { reading, positions, prices, liquidating };
  }

  async function holdings(vault: string, { config, pool }: Awaited<ReturnType<typeof knownVault>>): Promise<VaultHoldings> {
    const [cash, { reading, positions, prices, liquidating }] = await Promise.all([read<bigint>(reader, { contract: vault, method: "cash" }), pricesFor(vault, pool)]);
    return {
      owner: config.owner,
      situation: { pool: accrueAll(reading.pool, BigInt(reading.ledgerTime)), positions, usdc: STELLAR.usdc, cash },
      prices,
      liquidating,
    };
  }

  return {
    readHoldings: async (vault) => holdings(vault, await knownVault(vault, reads)),

    async readVault(vault, destination) {
      const known = await knownVault(vault, reads);
      const [held, fee, sale] = await Promise.all([
        holdings(vault, known),
        fromCircle(forwardFee(STELLAR.domain, destination.domain, FINALITY.standard.threshold)),
        saleFor(reader, known.sells),
      ]);
      const { owner, situation, prices, liquidating } = held;
      return { owner, situation: { ...situation, forwardFee: fee, creditBlockers: [], ...(liquidating ? { sale: null, saleBlocker: LIQUIDATING } : sale) }, prices };
    },

    async creditBlockers(vault) {
      return (await pricesFor(vault, (await knownVault(vault, reads)).pool)).prices.blockers;
    },

    build: (owner, vault, call, validUntil) => buildUnsigned(owner, paymentCall(vault, call), validUntil),
    buildForContract: (vault, call) => buildForSigners(reader, paymentCall(vault, call)),

    verify: verifySigned,
    validUntil: transactionValidUntil,
    buildConsent: async (owner, digest, validUntil) => buildConsent(owner, SCHEDULE_CONSENT, digest, validUntil),
    send: sendSigned,

    async readVaultState(vault) {
      const vaultRead = <T>(method: string) => read<T>(reader, { contract: vault, method });
      const [reserve, rule, paused] = await Promise.all([
        vaultRead<bigint>("reserve"),
        vaultRead<{ repay_bps: number; reserve_bps: number; max_repay: bigint } | null>("rule"),
        vaultRead<boolean>("paused"),
      ]);
      return {
        reserve,
        paused,
        rule: rule && { repayBps: rule.repay_bps, reserveBps: rule.reserve_bps, maxRepay: rule.max_repay },
      };
    },

    buildOwnerCall: (owner, vault, action, validUntil) => buildUnsigned(owner, ownerCall(owner, vault, action), validUntil),
    buildDeploy: (owner, validUntil) => buildUnsignedOperation(owner, deployVaultOperation(owner), validUntil),
    buildOwnerCallForSigners: (owner, vault, action) => buildForSigners(reader, ownerCall(owner, vault, action)),
    buildDeployForSigners: (owner) => operationForSigners(reader, deployVaultOperation(owner), "deploy"),
    hashOf: transactionHash,
    sendAndWait: async (envelope) => {
      const { hash, status, ledger, result } = await sendSignedAndWait(envelope);
      return { hash, status, ledger, result };
    },
    exists: contractExists,
    usdcHeld: (address) => read<bigint>(reader, { contract: STELLAR.usdc, method: "balance", args: [arg.address(address)] }),
    ownerOf: async (vault) => (await knownVault(vault, reads)).config.owner,
    wasmOf,
    schedule: (wallet, ruleId) => policySchedule(reader, wallet, ruleId),
    landedCall,
    rulesOf: (account) => contextRules(reader, account),
    limitsOf: (account, ruleId) => policySchedule(reader, account, ruleId),
    buildForSigners: (call) => buildForSigners(reader, call),
    fastAllowance: () => fastAllowance(),
    paymentCalls: (source, amount, collection, speed) => fromCircle(invoicePayment(amount, collection, speed, source)),
    readBurn: (source, tx, collection) => readCollectionBurn(tx as `0x${string}`, collection, source),
  };
}

/** What `contract` runs, as contractCode names it, or null if there's no contract. */
async function wasmOf(contract: string): Promise<string | null> {
  try {
    return await contractCode(contract);
  } catch (error) {
    if (rpcCode(error) === 404) return null;
    throw error;
  }
}

/** The fee account behind the relay. Its key signs only the transactions the relay builds around signed auth. */
export function feeRelayChain(feePayer: Keypair): FeeRelayChain {
  return {
    payer: feePayer.publicKey(),
    wasmOf,
    vaultOwner: (vault) => sponsoredOwner(vault, contractReads(feePayer.publicKey())),
    assemble: async (func, auth) => {
      const built = await buildWithAuth(feePayer.publicKey(), func, auth);
      if ("refused" in built) throw new Refused(built.refused);
      const { hash, fee, validUntil, transaction, authorizedBy, changes } = built;
      return { hash, maxFee: fee, validUntil, envelope: transaction, authorizedBy, changes };
    },
    send: async ({ envelope }) => {
      const { hash, status, ledger, feeStroops } = await signAndSubmit(envelope, feePayer);
      return { hash, status, ledger, charged: BigInt(feeStroops) };
    },
    outcome: async (hash, sentAfter, validUntil) => {
      const found = await server.getTransaction(hash);
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return { status: "landed", ledger: found.ledger, charged: BigInt(found.resultXdr.feeCharged) };
      if (found.status === rpc.Api.GetTransactionStatus.FAILED) return { status: "failed", charged: BigInt(found.resultXdr.feeCharged) };
      const seconds = (moment: Date): number => moment.getTime() / 1000;
      // Past its time bound by the network's own clock, on a node that remembers back to when it was sent, it never landed.
      if (Number(found.latestLedgerCloseTime) > seconds(validUntil) && Number(found.oldestLedgerCloseTime) < seconds(sentAfter)) return { status: "expired" };
      return { status: "pending" };
    },
  };
}

/**
 * The fee account sending starter XLM. Each transfer carries the fee account's authority for that
 * one call and nothing else, and its key signs it here, never anywhere else.
 */
export function starterChain(feePayer: Keypair): StarterChain {
  const relayed = feeRelayChain(feePayer);
  const payer = feePayer.publicKey();
  return {
    payer,
    network: async () => (await server.getNetwork()).passphrase,
    wasmOf,
    balance: () => xlmBalance(payer),
    assemble: async (account, amount) => {
      const transfer = new xdr.InvokeContractArgs({
        contractAddress: new Address(STELLAR.xlm).toScAddress(),
        functionName: "transfer",
        args: [arg.address(payer), arg.address(account), arg.i128(amount)],
      });
      const auth = new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(transfer), subInvocations: [] }),
      });
      const built = await buildWithAuth(payer, xdr.HostFunction.hostFunctionTypeInvokeContract(transfer), [auth]);
      if ("refused" in built) throw new Refused(built.refused);
      return { hash: built.hash, maxFee: built.fee, validUntil: built.validUntil, envelope: built.transaction };
    },
    send: relayed.send,
    outcome: relayed.outcome,
  };
}
