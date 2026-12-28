/**
 * Proves one more EVM chain both ways from the selling vault, before the API offers it.
 *
 * Out: the owner signs one vault call that funds a payout to the chain. Ethereum Sepolia's is
 * paid entirely from XLM sold through Soroswap, Arbitrum Sepolia's from half a sale and half
 * credit, so the sell and mixed plans each land once on testnet. Circle attests the burn and its
 * forwarding service mints on the chain.
 * In: the payout's recipient pays an invoice from that chain, gas paid in its own gas token or USDC. Circle attests,
 * the keeper delivers the message to the invoice's address and applies the owner's rule.
 *
 * The API refuses a chain until this evidence exists, so the vault is called directly here, with
 * the same arguments the API builds for that plan.
 *
 *   pnpm gate scripts/gates/new-chain.ts ethereum-sepolia
 *
 * Each direction is recorded on its own, in evidence/chains/<chain>-payout.json and -income.json, so a
 * chain can be offered for payouts before its income is proven. If the payout landed but a later step
 * failed, `--payout <stellar tx>` reads it back from the chain instead of selling again. Its timings
 * can't be measured then, so they're null. `--payout-only` stops once the payout is recorded, and
 * `--income-only` proves income alone, for a chain whose payout is already on record. An income record
 * already on file is never written over: `--rerun` records a second run beside it, as <record>-rerun.json.
 *
 * The payer pays its own gas with `--gas eth`, in ETH or POL as the chain uses: approve, then burn, as two plain transactions,
 * the way a browser wallet pays at checkout. Its record is <chain>-income-<code>.json. Otherwise gas is
 * paid in USDC through a bundler, Pimlico's public one unless `--bundler <url>` names another, and
 * the record is <chain>-income-gasless-<code>.json.
 *
 * The invoice's collection is opened only once the burn has landed, so a payment that never leaves
 * the payer leaves no empty collection behind. The vault gives its address before it exists.
 */
import { access, readFile } from "node:fs/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { erc20Abi, hexToBytes, isAddressEqual, parseEventLogs, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decodeMessage, forwarderHook } from "@veltrin/chains/cctp";
import { allocate, invoiceId, openCollection, poolRepayment } from "@veltrin/chains/collection";
import { evmClient, gasCurrency, usdcBalance } from "@veltrin/chains/evm";
import { forwardFee, isAttested, waitForMessage } from "@veltrin/chains/iris";
import { BLEND_POOL, STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { ownerCall } from "@veltrin/chains/owner";
import { sendPayingGasInUsdc, type PreVerificationGas } from "@veltrin/chains/gasless";
import { sendPayingOwnGas } from "@veltrin/chains/own-gas";
import { collectionPayment } from "@veltrin/chains/payment";
import { evmChain, type EvmChain } from "@veltrin/chains/registry";
import { xlmUsdcMarket } from "@veltrin/chains/soroswap";
import { arg, invoke, read, summarize, transactionEvents, type ContractEvent } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { balanceOf, payoutArg, saleArg, toCctpUnits, toStellarUnits } from "@veltrin/chains/vault";
import { DEFAULT_INBOUND_SPEED, FINALITY } from "@veltrin/domain/finality";
import { amountInFor, amountOut } from "@veltrin/domain/swap";
import { record } from "./lib/evidence.ts";
import { deployedVault, RUN } from "./lib/vault.ts";

/** What reaches the recipient, six decimals: enough to pay the invoice back and its gas in USDC. */
const NET = 3_000_000n;
/** What the invoice asks the recipient to pay back in, six decimals. */
const INCOME = 1_000_000n;
const SLIPPAGE_BPS = 100n;
const BASIS_POINTS = 10_000n;
/** Collateral the vault keeps in the pool for sales and credit, Stellar units. */
const COLLATERAL = 1_000_0000000n;
const RULE = { repayBps: 5000, reserveBps: 2000, maxRepay: 100_0000000n };
const TIMEOUT_MS = 45 * 60 * 1000;

const incomeOnly = process.argv.includes("--income-only");
const named = evmChain(process.argv[2] ?? "");
assert(
  named !== undefined && (named.key !== "base-sepolia" || incomeOnly),
  "name a chain to prove: ethereum-sepolia, arbitrum-sepolia or polygon-amoy, or base-sepolia with --income-only",
);
const chain: EvmChain = named;
const mixed = chain.key === "arbitrum-sepolia";
const resumeFlag = process.argv.indexOf("--payout");
const resumedPayout = resumeFlag === -1 ? null : process.argv[resumeFlag + 1];
assert(resumedPayout !== undefined, "--payout needs the payout's Stellar transaction hash");
const option = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
};
const ownGas = option("--gas") === "eth";
assert(option("--gas") === undefined || ownGas, "--gas takes eth, or leave it out to pay gas in USDC");
const bundler = option("--bundler");
assert(!(ownGas && bundler), "--bundler only applies when gas is paid in USDC");
const incomeRecord = `${chain.key}-income-${ownGas ? "" : "gasless-"}${RUN}${process.argv.includes("--rerun") ? "-rerun" : ""}`;
const onFile = (file: URL): Promise<boolean> => access(file).then(() => true, () => false);
assert(
  process.argv.includes("--payout-only") || !(await onFile(new URL(`../../evidence/chains/${incomeRecord}.json`, import.meta.url))),
  `${incomeRecord}.json is already on file; pass --rerun to record a second run beside it`,
);

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const payerKey = requireEnv("BASE_SECRET") as Hex;
const payer = privateKeyToAccount(payerKey).address;
const vault = await deployedVault();

const ownerSends = async (action: Parameters<typeof ownerCall>[2]) => {
  const receipt = await invoke(owner, ownerCall(owner.publicKey(), vault, action));
  assert(receipt.status === "SUCCESS", `${action.kind} ${receipt.hash} failed`);
  return summarize(receipt);
};
const vaultRead = <T>(method: string) => read<T>(owner.publicKey(), { contract: vault, method });
const collateral = async () => {
  const positions = await read<{ collateral: Record<string, bigint> }>(owner.publicKey(), {
    contract: BLEND_POOL,
    method: "get_positions",
    args: [arg.address(vault)],
  });
  return Object.values(positions.collateral).reduce((total, shares) => total + shares, 0n);
};

const setup: Record<string, unknown> = {};
if ((await vaultRead<unknown>("rule")) == null) setup.rule = await ownerSends({ kind: "set_rule", ...RULE });
if ((await collateral()) === 0n) setup.deposit = await ownerSends({ kind: "deposit", asset: STELLAR.xlm, amount: COLLATERAL });

const vaultEvent = (events: ContractEvent[], name: string) => events.find(({ contract, topics }) => contract === vault && topics[0] === name);
const cashBefore = await vaultRead<bigint>("cash");
const debtBefore = await vaultRead<bigint>("debt");
const heldBefore = await usdcBalance(chain, payer);

async function sellAndPayOut() {
  const fee = await forwardFee(STELLAR.domain, chain.domain, FINALITY.standard.threshold);
  const burn = toStellarUnits(NET + fee);
  const market = await xlmUsdcMarket(owner.publicKey());
  const soldFor = mixed ? burn / 2n : burn;
  const sellAmount = amountInFor(market, (soldFor * (BASIS_POINTS + SLIPPAGE_BPS) + BASIS_POINTS - 1n) / BASIS_POINTS);
  assert(sellAmount !== null, "the Soroswap pair is too thin for this sale");
  const sale = { asset: STELLAR.xlm, amount: sellAmount, minimum: soldFor };
  const borrow = burn - soldFor;
  const receipt = await invoke(owner, {
    contract: vault,
    method: "sell_and_pay_out",
    args: [
      saleArg(sale),
      arg.i128(borrow),
      payoutArg({ amount: burn, maxFee: toStellarUnits(fee), domain: chain.domain, recipient: payer, forward: true }),
    ],
  });
  assert(receipt.status === "SUCCESS", `sell_and_pay_out ${receipt.hash} failed`);
  const sold = vaultEvent(receipt.events, "sold");
  assert(sold !== undefined, "the vault published no Sold event");
  return {
    hash: receipt.hash,
    transaction: summarize(receipt),
    sale: { ...sale, received: (sold.data as { received: bigint }).received, quotedOut: amountOut(market, sellAmount) },
    borrowed: borrow,
    burn,
    maxFee: toStellarUnits(fee) as bigint | null,
    burnedAt: performance.now() as number | null,
  };
}

async function readPayout(hash: string) {
  const found = await transactionEvents(hash);
  assert(found !== undefined, `${hash} isn't a successful transaction`);
  const sold = vaultEvent(found.events, "sold");
  const paid = vaultEvent(found.events, "paid_out");
  assert(sold !== undefined && paid !== undefined, `${hash} isn't a sale and payout from ${vault}`);
  const { amount, received } = sold.data as { amount: bigint; received: bigint };
  const { amount: burn, borrowed } = paid.data as { amount: bigint; borrowed: bigint };
  return {
    hash,
    transaction: { hash, status: "SUCCESS", ledger: found.ledger, readBack: true },
    sale: { asset: STELLAR.xlm, amount, minimum: null, received, quotedOut: null },
    borrowed,
    burn,
    maxFee: null,
    burnedAt: null,
  };
}

const chainRecord = { name: chain.name, domain: chain.domain, chainId: chain.chainId, usdc: chain.usdc, messenger: chain.messenger, transmitter: chain.transmitter };
if (!incomeOnly) {
  const payout = resumedPayout ? await readPayout(resumedPayout) : await sellAndPayOut();
  console.error(`paid out to ${chain.name}: ${payout.hash}`);
  const since = (start: number | null) => (start === null ? null : Math.round(performance.now() - start));

  const outAttested = await waitForMessage(STELLAR.domain, payout.hash, TIMEOUT_MS, isAttested);
  const burnToAttestationMs = since(payout.burnedAt);
  const outAttestedAt = payout.burnedAt === null ? null : performance.now();
  const forwarded = await waitForMessage(STELLAR.domain, payout.hash, TIMEOUT_MS, (message) => Boolean(message.forwardTxHash));
  const outMint = await evmClient(chain).waitForTransactionReceipt({ hash: forwarded.forwardTxHash! });
  assert(outMint.status === "success", `the mint ${forwarded.forwardTxHash} failed on ${chain.name}`);
  const attestationToMintMs = since(outAttestedAt);
  const arrived = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: outMint.logs })
    .filter(({ address, args }) => isAddressEqual(address, chain.usdc) && isAddressEqual(args.to, payer))
    .reduce((total, { args }) => total + args.value, 0n);
  assert(arrived >= NET, `${chain.name} received ${arrived}, less than the ${NET} promised`);
  console.error(`minted on ${chain.name}: ${outMint.transactionHash}`);

  const payoutFile = new URL(`../../evidence/chains/${chain.key}-payout-${RUN}.json`, import.meta.url);
  // A resumed run reads the payout back without its timings, so it never replaces a timed record.
  if (!(await onFile(payoutFile))) {
    await record(
      `${chain.key}-payout-${RUN}`,
      {
        chain: chainRecord,
        vault,
        vaultWasm: VAULT_WASM,
        unit: "Stellar units have seven decimals, EVM USDC six",
        setup,
        payout: {
          plan: payout.borrowed > 0n ? "sell_and_credit" : "sell",
          transaction: payout.transaction,
          sale: payout.sale,
          borrowed: payout.borrowed,
          burn: payout.burn,
          maxFee: payout.maxFee,
          cashBefore: resumedPayout ? null : cashBefore,
          debtBefore: resumedPayout ? null : debtBefore,
          debtAfter: await vaultRead<bigint>("debt"),
          attestation: { nonce: decodeMessage(outAttested.message).nonce, status: outAttested.status },
          mint: { hash: outMint.transactionHash, block: outMint.blockNumber, url: `${chain.explorer}/tx/${outMint.transactionHash}` },
          recipient: payer,
          sent: toCctpUnits(payout.burn),
          arrived,
          circleFee: toCctpUnits(payout.burn) - arrived,
          heldBefore: resumedPayout ? null : heldBefore,
          burnToAttestationMs,
          attestationToMintMs,
        },
      },
      "chains",
    );
  }
}
if (process.argv.includes("--payout-only")) process.exit(0);

/** Pimlico's refusals on record for this chain, as the preVerificationGas each signed and the amount it required. */
async function refusals(): Promise<{ signed: bigint; required: bigint }[]> {
  const file = new URL(`../../evidence/chains/${chain.key}-income-gasless-refused-${RUN}.json`, import.meta.url);
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) return [];
  const { attempts } = JSON.parse(text) as { attempts: { signedPreVerificationGas?: string; requiredPreVerificationGas?: string }[] };
  return attempts.flatMap(({ signedPreVerificationGas: signed, requiredPreVerificationGas: required }) =>
    signed && required ? [{ signed: BigInt(signed), required: BigInt(required) }] : [],
  );
}

/** The requirement on the line through the first and last refusal, or null with fewer than two to draw it. */
function requirementLine(known: { signed: bigint; required: bigint }[]): (signed: bigint) => bigint | null {
  const [first, last] = [known[0], known.at(-1)];
  if (!first || !last || first.signed === last.signed) return () => null;
  return (signed) => first.required + ((signed - first.signed) * (last.required - first.required)) / (last.signed - first.signed);
}

const invoice = invoiceId(`new-chain ${chain.key} ${Date.now()}`);
const collectionAddress = await read<string>(owner.publicKey(), { contract: vault, method: "collection", args: [arg.bytes(invoice)] });
const payerBefore = await usdcBalance(chain, payer);
const { calls } = await collectionPayment(INCOME, collectionAddress, DEFAULT_INBOUND_SPEED, chain);
const predictRequirement = requirementLine(await refusals());
let preVerificationGas: (PreVerificationGas & { predictedRequired: bigint | null }) | null = null;
const sentOwn = ownGas ? await sendPayingOwnGas(payerKey, calls, chain) : null;
const inBurn = sentOwn
  ? sentOwn.at(-1)!.hash
  : await sendPayingGasInUsdc(payerKey, calls, chain, {
      bundlerUrl: bundler,
      beforeSigning(gas) {
        const predictedRequired = predictRequirement(gas.signed);
        preVerificationGas = { ...gas, predictedRequired };
        console.error(`preVerificationGas: estimated ${gas.estimated}, signing ${gas.signed}, predicted requirement ${predictedRequired ?? "none on record"}`);
      },
    });
const inBurnedAt = performance.now();
const collection = await openCollection(owner, vault, invoice);
assert(collection.address === collectionAddress, `the vault opened ${collection.address}, not ${collectionAddress}`);
const usdcGas = payerBefore - (await usdcBalance(chain, payer)) - INCOME;
const gas = sentOwn
  ? { paidIn: gasCurrency(chain).symbol, approve: sentOwn[0], burn: sentOwn[1], totalWei: sentOwn.reduce((total, { gasPaid }) => total + gasPaid, 0n) }
  : { paidIn: "USDC", bundler: bundler ?? "Pimlico's public bundler", paidInUsdc: usdcGas, preVerificationGas };
console.error(`burned on ${chain.name}: ${inBurn}`);

const inAttested = await waitForMessage(chain.domain, inBurn, TIMEOUT_MS, isAttested);
const inAttestedAt = performance.now();
const hookInMessage = decodeMessage(inAttested.message).hookData;
assert(hookInMessage === forwarderHook(collection.address), "the attested message carries a different hook");
const inMint = await invoke(keeper, {
  contract: STELLAR.forwarder,
  method: "mint_and_forward",
  args: [arg.bytes(hexToBytes(inAttested.message)), arg.bytes(hexToBytes(inAttested.attestation))],
});
assert(inMint.status === "SUCCESS", `mint_and_forward ${inMint.hash} failed`);
const inMintedAt = performance.now();
const received = await balanceOf(owner, STELLAR.usdc, collection.address);
assert(received > 0n && received <= toStellarUnits(INCOME), "the collection received the wrong amount");
const applied = await allocate(keeper, vault, invoice);
const repaid = applied.split.repaid > 0n ? poolRepayment(applied.receipt, BLEND_POOL) : null;

await record(
  incomeRecord,
  {
    chain: chainRecord,
    vault,
    vaultWasm: VAULT_WASM,
    unit: "Stellar units have seven decimals, EVM USDC six",
    income: {
      invoice: Buffer.from(invoice).toString("hex"),
      collection: collection.address,
      opened: summarize(collection.receipt),
      burn: { hash: inBurn, amount: INCOME, url: `${chain.explorer}/tx/${inBurn}`, finalityThreshold: FINALITY[DEFAULT_INBOUND_SPEED].threshold },
      payer,
      gas,
      attestation: { nonce: decodeMessage(inAttested.message).nonce, status: inAttested.status },
      mint: summarize(inMint),
      receivedStellarUnits: received,
      circleFee: INCOME - received / 10n,
      allocation: { transaction: summarize(applied.receipt), split: applied.split, poolRepayment: repaid },
      burnToAttestationMs: Math.round(inAttestedAt - inBurnedAt),
      attestationToMintMs: Math.round(inMintedAt - inAttestedAt),
    },
  },
  "chains",
);
