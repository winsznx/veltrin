/**
 * Builds the contracts from this checkout, uploads the vault policy's wasm and deploys the one policy
 * contract every smart account shares, from the owner account in `.env` under VAULT_POLICY_SALT. It
 * records the hash, the source commit and both transactions in `evidence/deploy/vault-policy-<code>.json`,
 * never over an earlier record. The policy has no constructor, no admin and no upgrade.
 *
 *   pnpm gate scripts/deploy-policy.ts
 */
import { existsSync } from "node:fs";
import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { contractAddress, VAULT_POLICY_SALT } from "@veltrin/chains/addresses";
import { VAULT_POLICY, VAULT_POLICY_WASM } from "@veltrin/chains/network";
import { contractExists, contractWasm, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { buildCommitted, builtCode, sendAs, uploadCode } from "./gates/lib/code.ts";
import { record } from "./gates/lib/evidence.ts";

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const policy = contractAddress(owner.publicKey(), VAULT_POLICY_SALT);
assert(policy === VAULT_POLICY, `the owner in .env deploys the policy at ${policy}, not VAULT_POLICY ${VAULT_POLICY}`);

const recordName = `vault-policy-${VAULT_POLICY_WASM.slice(0, 12)}`;
if (existsSync(new URL(`../evidence/deploy/${recordName}.json`, import.meta.url))) {
  throw new Error(`evidence/deploy/${recordName}.json already records the policy, and a deploy record is never overwritten`);
}

const commit = buildCommitted();
const code = await uploadCode(owner, "vault policy", await builtCode("veltrin_vault_policy.wasm", VAULT_POLICY_WASM));
const deployed = (await contractExists(policy))
  ? "already deployed"
  : summarize(
      await sendAs(
        owner,
        Operation.createCustomContract({
          address: new Address(owner.publicKey()),
          wasmHash: Buffer.from(VAULT_POLICY_WASM, "hex"),
          salt: Buffer.from(VAULT_POLICY_SALT),
        }),
      ),
    );
assert((await contractWasm(policy)) === VAULT_POLICY_WASM, `${policy} doesn't run the policy code this tree builds`);

await record(
  recordName,
  {
    builtFrom: { commit, stellarCli: "30.0.1", command: "pnpm build:contracts" },
    code: [code],
    policy: { address: policy, deployer: owner.publicKey(), salt: "sha256(\"veltrin vault policy 1\")", deploy: deployed },
    audit: "New Veltrin code. It has not been audited.",
    check: "stellar contract fetch --id <policy> --network testnet | shasum -a 256",
  },
  "deploy",
);
