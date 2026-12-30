/**
 * Proves the worker's own mint on one EVM chain, made by the deployed worker and nobody else.
 *
 * The owner signs a payout straight to the vault with forwarding off, so Circle's forwarding service
 * is never asked to mint it. The deployed worker finds the payout in the vault's events and, since no
 * forwarder will deliver it, submits Circle's message itself as an EIP-7702 gasless call as soon as it
 * is attested: the path it takes for any payout Circle's forwarder hasn't delivered in two minutes.
 * The gate waits until the deployed API's activity shows the payout delivered, then reads the mint:
 * it must be the relayer's successful user operation through EntryPoint v0.8. Balances on both sides
 * show the vault paid once and the payee received what the receipt says.
 *
 *   VELTRIN_API=https://api.veltrin.xyz pnpm gate scripts/gates/fallback-mint.ts arbitrum-sepolia
 *
 * With `late` after the chain, the payout asks Circle's forwarder but allows it no fee, so it has no
 * reason to deliver. The worker then has to wait out the forwarder's two minutes before it mints,
 * and the run is recorded only if it did. If Circle mints it anyway, the gate fails and records nothing.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { isAddressEqual, keccak256, parseEventLogs, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { entryPoint08Abi } from "viem/account-abstraction";
import { decodeMessage } from "@veltrin/chains/cctp";
import { evmClient, usdcBalance } from "@veltrin/chains/evm";
import { isAttested, waitForMessage } from "@veltrin/chains/iris";
import { STELLAR } from "@veltrin/chains/network";
import { evmChain } from "@veltrin/chains/registry";
import { invoke, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { payoutArg, toCctpUnits, toStellarUnits, vaultRead } from "@veltrin/chains/vault";
import { record } from "./lib/evidence.ts";
import { ownMintProblem, workerWaitedMs, type OwnMintRun } from "./lib/own-mint.ts";
import { deployedVault, RUN } from "./lib/vault.ts";

/** The smallest payout made outside the app that the worker relays itself, six decimals. */
const AMOUNT = 1_000_000n;
const POLL_MS = 5_000;
const TIMEOUT_MS = 15 * 60_000;

interface Receipt {
  kind: "transfer";
  madeOutsideApp: boolean;
  state: string;
  speed: string;
  funds: string;
  sent: string | null;
  delivered: string | null;
  fee: string | null;
  transactions: { burn: { hash: string }; mint: { hash: string; url: string } | null };
  timeline: { state: string; at: string }[];
}

const MEANING: Record<OwnMintRun, string> = {
  direct: "The owner paid out straight to the vault with forwarding off, so Circle's forwarding service was never asked to mint it. The deployed worker found the payout and minted it itself with a gasless user operation from its relayer through EntryPoint v0.8, gas paid in USDC through Circle's paymaster.",
  late: "The owner paid out straight to the vault asking Circle's forwarder to mint it, with no fee allowed for that. The forwarder didn't deliver it in two minutes, so the deployed worker minted it itself with a gasless user operation from its relayer through EntryPoint v0.8, gas paid in USDC through Circle's paymaster.",
};

const chain = evmChain(process.argv[2] ?? "");
assert(chain !== undefined, "name the chain the payout goes to, such as arbitrum-sepolia");
const run: OwnMintRun = process.argv[3] === "late" ? "late" : "direct";
assert(process.argv[3] === undefined || run === "late", "the only word after the chain is late");
const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
/** The deployed worker relays with the demo payer's key. */
const relayerKey = requireEnv("BASE_SECRET") as Hex;
const relayer = privateKeyToAccount(relayerKey).address;
/** Not the relayer, so the gas it pays never blurs what the payee received. */
const payee = privateKeyToAccount(keccak256(relayerKey)).address;
const vault = await deployedVault();

const burned = toStellarUnits(AMOUNT);
const [cashBefore, heldBefore] = await Promise.all([vaultRead<bigint>(owner, vault, "cash"), usdcBalance(chain, payee)]);
assert(cashBefore >= burned, `the vault holds ${cashBefore} in cash and the payout needs ${burned}`);

const payout = await invoke(owner, {
  contract: vault,
  method: "pay_out",
  args: [payoutArg({ amount: burned, maxFee: 0n, domain: chain.domain, recipient: payee, forward: run === "late" })],
});
assert(payout.status === "SUCCESS", `pay_out ${payout.hash} failed`);
const paidAt = performance.now();
console.error(`payout ${payout.hash}, ${run === "late" ? "forwarding on with no fee for it" : "forwarding off"}, to ${payee} on ${chain.name}`);

const listed = async (): Promise<Receipt | undefined> => {
  const response = await fetch(`${api}/vaults/${vault}/activity`);
  assert(response.ok, `the activity answered ${response.status}`);
  const entries = (await response.json()) as { kind: string; transactions?: { burn: { hash: string } } }[];
  return entries.find((entry): entry is Receipt => entry.kind === "transfer" && entry.transactions?.burn.hash === payout.hash);
};

let receipt: Receipt | undefined;
while (!receipt) {
  assert(performance.now() - paidAt < TIMEOUT_MS, `the payout wasn't delivered within ${TIMEOUT_MS / 1000} s`);
  await sleep(POLL_MS);
  const entry = await listed();
  assert(entry?.funds !== "needs_attention", `the payout needs attention: ${JSON.stringify(entry)}`);
  if (entry?.funds === "delivered" && entry.transactions.mint) receipt = entry;
}
const deliveredAfterMs = Math.round(performance.now() - paidAt);

const attested = await waitForMessage(STELLAR.domain, payout.hash, TIMEOUT_MS, isAttested);
const mintHash = receipt.transactions.mint!.hash as Hex;
const client = evmClient(chain);
const [mintTransaction, mintReceipt] = await Promise.all([client.getTransaction({ hash: mintHash }), client.getTransactionReceipt({ hash: mintHash })]);
assert(mintReceipt.status === "success", `the mint ${mintHash} failed`);
const operations = parseEventLogs({ abi: entryPoint08Abi, eventName: "UserOperationEvent", logs: mintReceipt.logs });
const problem = ownMintProblem(
  {
    hookData: decodeMessage(attested.message).hookData,
    mintTo: mintTransaction.to,
    userOperations: operations.map(({ args }) => ({ sender: args.sender, success: args.success })),
    timeline: receipt.timeline,
    madeOutsideApp: receipt.madeOutsideApp,
  },
  relayer,
  run,
);
assert(problem === undefined, `${mintHash} is not the worker's own mint: ${problem}`);
const operation = operations.find(({ args }) => isAddressEqual(args.sender, relayer))!;

const vaultPaid = toCctpUnits(cashBefore - (await vaultRead<bigint>(owner, vault, "cash")));
const payeeReceived = (await usdcBalance(chain, payee)) - heldBefore;
assert(vaultPaid === AMOUNT, `the vault paid ${vaultPaid}, expected ${AMOUNT}`);
assert(receipt.delivered !== null, "a delivered payout shows what arrived");
assert(payeeReceived === parseUnits(receipt.delivered, 6), `the payee received ${payeeReceived}, the receipt says ${receipt.delivered}`);
const start = new Date(receipt.timeline[0]!.at).getTime();

await record(
  `${chain.key}-${run === "late" ? "late" : "fallback"}-mint-${RUN}`,
  {
    meaning: MEANING[run],
    unit: "USDC, six decimals",
    chain: { key: chain.key, name: chain.name, chainId: chain.chainId, domain: chain.domain },
    vault,
    api,
    state: receipt.state,
    speed: receipt.speed,
    burn: payout.hash,
    mint: mintHash,
    burned: AMOUNT,
    delivered: receipt.delivered,
    fee: receipt.fee,
    payout: { ...summarize(payout), maxFee: 0n, forward: run === "late", recipient: payee },
    attestation: { nonce: decodeMessage(attested.message).nonce, hookData: decodeMessage(attested.message).hookData },
    mintTransaction: {
      url: `${chain.explorer}/tx/${mintHash}`,
      to: mintTransaction.to,
      bundler: mintTransaction.from,
      block: mintReceipt.blockNumber,
      userOperation: {
        hash: operation.args.userOpHash,
        sender: operation.args.sender,
        paymaster: operation.args.paymaster,
        success: operation.args.success,
        actualGasUsed: operation.args.actualGasUsed,
        actualGasCostWei: operation.args.actualGasCost,
      },
    },
    relayer,
    vaultPaid,
    payeeReceived,
    deliveredAfterMs,
    workerWaitedMs: workerWaitedMs(receipt.timeline),
    timeline: receipt.timeline.map(({ state, at }) => ({ state, atMs: new Date(at).getTime() - start })),
  },
  "chains",
);
