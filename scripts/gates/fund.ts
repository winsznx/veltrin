/** Buys a small working balance of Circle testnet USDC with Friendbot XLM on the Stellar DEX. */
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { record } from "./lib/evidence.ts";
import { STELLAR, requireEnv } from "./lib/network.ts";
import { server, submit, summarize } from "./lib/stellar.ts";

const USDC_WANTED = "100";
const XLM_LIMIT = "200";

const usdc = new Asset("USDC", STELLAR.usdcIssuer);
const purchases = [];

for (const role of ["OWNER_SECRET", "PAYER_SECRET"]) {
  const signer = Keypair.fromSecret(requireEnv(role));
  const account = await server.getAccount(signer.publicKey());
  const transaction = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: XLM_LIMIT,
        destination: signer.publicKey(),
        destAsset: usdc,
        destAmount: USDC_WANTED,
      }),
    )
    .setTimeout(60)
    .build();
  transaction.sign(signer);
  purchases.push({ account: signer.publicKey(), usdc: USDC_WANTED, ...summarize(await submit(transaction)) });
}

await record("funding", { purchases });
