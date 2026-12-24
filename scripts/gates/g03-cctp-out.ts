/** G0.3: three burns from the vault to Base Sepolia, delivered by Circle's forwarding service. */
import { Keypair } from "@stellar/stellar-sdk";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseUsdcBalance } from "@veltrin/chains/base";
import { forwardFee, isAttested, waitForMessage } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { invoke, summarize } from "@veltrin/chains/stellar";
import { payoutArg, toCctpUnits, toStellarUnits } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const RUNS = 3;
const AMOUNT = 1_0000000n;
const STANDARD_FINALITY = 2000;
const TIMEOUT_MS = 10 * 60 * 1000;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const vault = requireEnv("VAULT_ID");
const recipient = privateKeyToAccount(requireEnv("BASE_SECRET") as `0x${string}`).address;

const runs = [];
for (let run = 1; run <= RUNS; run++) {
  const maxFee = await forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, STANDARD_FINALITY);
  const before = await baseUsdcBalance(recipient);

  const burn = await invoke(owner, {
    contract: vault,
    method: "pay_out",
    args: [payoutArg({ amount: AMOUNT, maxFee: toStellarUnits(maxFee), domain: BASE_SEPOLIA.domain, recipient, forward: true })],
  });
  assert(burn.status === "SUCCESS", `burn ${burn.hash} failed`);
  const burnedAt = performance.now();

  await waitForMessage(STELLAR.domain, burn.hash, TIMEOUT_MS, isAttested);
  const attestedAt = performance.now();

  const delivered = await waitForMessage(STELLAR.domain, burn.hash, TIMEOUT_MS, (m) => Boolean(m.forwardTxHash));
  const mintHash = delivered.forwardTxHash!;
  const mint = await base.waitForTransactionReceipt({ hash: mintHash });
  const mintedAt = performance.now();
  assert(mint.status === "success", `mint ${mintHash} failed`);

  const received = (await baseUsdcBalance(recipient)) - before;
  runs.push({
    run,
    burn: summarize(burn),
    mint: { hash: mintHash, block: mint.blockNumber },
    burnToAttestationMs: Math.round(attestedAt - burnedAt),
    attestationToMintMs: Math.round(mintedAt - attestedAt),
    burnToMintMs: Math.round(mintedAt - burnedAt),
    sent: toCctpUnits(AMOUNT),
    received,
    fee: toCctpUnits(AMOUNT) - received,
  });
  console.error(`run ${run}: ${burn.hash} -> ${mintHash}`);
}

await record("G0.3", { vault, recipient, unit: "USDC, six decimals", runs });
