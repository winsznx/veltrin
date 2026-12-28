/** What the gate passes the passkey page. The fee key is a throwaway made for one run. */
export interface PasskeySetup {
  /** The gate's relay, which retries the network on the page's behalf. */
  rpcUrl: string;
  networkPassphrase: string;
  accountWasmHash: string;
  webauthnVerifier: string;
  ed25519Verifier: string;
  feeSecret: string;
}

export interface Submitted {
  hash: string;
}

export interface CreatedWallet extends Submitted {
  contractId: string;
  credentialId: string;
}

export interface RecoverySigner extends Submitted {
  ruleId: number;
}

/** What the passkey page offers the gate. Each call runs in the browser and signs with the passkey unless it says otherwise. */
export interface PasskeyPage {
  create(setup: PasskeySetup): Promise<CreatedWallet>;
  /** Signs one operation, given as base64 XDR, with the passkey and submits it. */
  sign(operation: string, contractId: string, method: string): Promise<Submitted>;
  /** Adds a rule scoped to the account itself whose one signer is the Ed25519 key `publicKey`, given in hex. */
  addRecoverySigner(publicKey: string): Promise<RecoverySigner>;
  /** Renames the recovery rule, signed by the recovery key alone and never by the passkey. */
  useRecoverySigner(ruleId: number, secret: string): Promise<Submitted>;
}

declare global {
  interface Window {
    passkeyGate: PasskeyPage;
  }
}
