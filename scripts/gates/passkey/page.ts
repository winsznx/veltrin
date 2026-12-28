import { Config, contract, Keypair, xdr } from "@stellar/stellar-sdk";
import { createCallContractContext, createEd25519Signer, SmartAccountKit, type TransactionResult } from "smart-account-kit";
import type { PasskeyPage, PasskeySetup, Submitted } from "./gate-api.ts";

let session: { kit: SmartAccountKit; setup: PasskeySetup } | undefined;

function connected(): { kit: SmartAccountKit; setup: PasskeySetup; wallet: string } {
  const wallet = session?.kit.contractId;
  if (!session || !wallet) throw new Error("create the smart account first");
  return { ...session, wallet };
}

function submitted(result: TransactionResult, what: string): Submitted {
  if (!result.success) throw new Error(`${what} failed: ${result.error.message}${result.hash ? ` in ${result.hash}` : ""}`);
  return { hash: result.hash };
}

const hexBytes = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

window.passkeyGate = {
  async create(setup) {
    // The gate serves its retrying RPC relay on localhost, over plain HTTP.
    Config.setAllowHttp(new URL(setup.rpcUrl).hostname === "localhost");
    const kit = new SmartAccountKit({
      rpcUrl: setup.rpcUrl,
      networkPassphrase: setup.networkPassphrase,
      accountWasmHash: setup.accountWasmHash,
      webauthnVerifierAddress: setup.webauthnVerifier,
      ed25519VerifierAddress: setup.ed25519Verifier,
      deployerSecret: setup.feeSecret,
      rpName: "Veltrin passkey gate",
    });
    session = { kit, setup };
    const created = await kit.createWallet("Veltrin", "passkey-gate", {
      autoSubmit: true,
      forceMethod: "rpc",
      authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required" },
    });
    if (!created.submitResult) throw new Error("the kit returned no deployment result");
    const { hash } = submitted(created.submitResult, "deploying the smart account");
    return { hash, contractId: created.contractId, credentialId: created.credentialId };
  },

  async sign(operation, contractId, method) {
    const { kit, setup } = connected();
    const transaction = await contract.AssembledTransaction.buildWithOp(xdr.Operation.fromXDR(operation, "base64"), {
      contractId,
      method,
      networkPassphrase: setup.networkPassphrase,
      rpcUrl: setup.rpcUrl,
      publicKey: Keypair.fromSecret(setup.feeSecret).publicKey(),
      parseResultXdr: (result: xdr.ScVal) => result,
    });
    return submitted(await kit.signAndSubmit(transaction, { forceMethod: "rpc" }), method);
  },

  async addRecoverySigner(publicKey) {
    const { kit, setup, wallet } = connected();
    const signer = createEd25519Signer(setup.ed25519Verifier, hexBytes(publicKey));
    const transaction = await kit.rules.add(createCallContractContext(wallet), "Recovery", [signer], new Map());
    const { hash } = submitted(await kit.signAndSubmitAdmin(transaction, { forceMethod: "rpc" }), "adding the recovery signer");
    const rule = (await kit.rules.list()).find(({ name }) => name === "Recovery");
    if (!rule) throw new Error(`the account lists no Recovery rule after ${hash}`);
    return { hash, ruleId: rule.id };
  },

  async useRecoverySigner(ruleId, secret) {
    const { kit, setup } = connected();
    const { publicKey } = kit.externalSigners.addEd25519FromSecret(secret);
    const transaction = await kit.rules.updateName(ruleId, "Recovery, used once");
    // The kit signs with an Ed25519 key only when it is told the key's on-chain signer, and skips it silently otherwise.
    const signer = createEd25519Signer(setup.ed25519Verifier, hexBytes(publicKey));
    // The default rule matches calls to the account too, so the recovery rule has to be named.
    const result = await kit.multiSigners.adminOperation(transaction, [{ type: "ed25519", ed25519PublicKey: publicKey, signer }], {
      forceMethod: "rpc",
      resolveContextRuleIds: () => [ruleId],
    });
    return submitted(result, "the recovery signer's change");
  },
} satisfies PasskeyPage;
