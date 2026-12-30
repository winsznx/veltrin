import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Address, hash, Keypair, nativeToScVal, Operation, StrKey, xdr } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_WASM, WEBAUTHN_VERIFIER } from "@veltrin/chains/network";
import { deployVaultOperation } from "@veltrin/chains/owner";
import { STELLAR_ASSET, SubmissionRejected, Unconfirmed } from "@veltrin/chains/stellar";
import { entryAddress } from "@veltrin/chains/smart-account";
import type { Database } from "@veltrin/store/database";
import { deployedBySponsor, requestDigest, sponsoredToday, transactionFor } from "@veltrin/store/sponsored";
import { KIT_DEPLOYER } from "@veltrin/chains/account-birth";
import { contractAddress, vaultOf } from "@veltrin/chains/addresses";
import { temporaryDatabase } from "@veltrin/store/testing";
import { FeeRelay, Refused, RELAY_CAPS, type Assembled, type FeeRelayChain, type Outcome, type RelayCaps } from "./fee-relay.ts";
import { RequestError } from "./payments.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const PAYER = Keypair.random().publicKey();
/** The client address a request came from, as the server reads it. */
const CLIENT = "203.0.113.7";
const contract = () => StrKey.encodeContract(randomBytes(32));
const OWNER = contract();
const VAULT = contract();
const ACCOUNT = contract();
const OTHER = contract();
const OTHER_ASSET = contract();
const ACCOUNT_VAULT = vaultOf(ACCOUNT);
const WASM: Record<string, string> = {
  [VAULT]: VAULT_WASM,
  [ACCOUNT]: SMART_ACCOUNT_WASM,
  [ACCOUNT_VAULT]: VAULT_WASM,
  [OTHER]: "ab".repeat(32),
  [OTHER_ASSET]: STELLAR_ASSET,
};

const invocation = (target: string, method: string) =>
  new xdr.InvokeContractArgs({ contractAddress: new Address(target).toScAddress(), functionName: method, args: [] });
const call = (target: string, method: string) => xdr.HostFunction.hostFunctionTypeInvokeContract(invocation(target, method));
const assetCall = (asset: string, method: string, from: string, to: string) =>
  new xdr.InvokeContractArgs({
    contractAddress: new Address(asset).toScAddress(),
    functionName: method,
    args: [new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(1_000_000n, { type: "i128" })],
  });
const onAsset = (asset: string, method: string, from: string, to: string) => xdr.HostFunction.hostFunctionTypeInvokeContract(assetCall(asset, method, from, to));
const usdc = (method: string, from: string, to: string) => onAsset(STELLAR.usdc, method, from, to);
function hostFunction({ body }: xdr.Operation): xdr.HostFunction {
  if (body.type !== "invokeHostFunction") throw new Error(`${body.type} is not a host function`);
  return body.invokeHostFunctionOp.hostFunction;
}
const signerOf = (verifier: string, key: Buffer) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(verifier).toScVal(), xdr.ScVal.scvBytes(key)]);
/** A passkey's key data: its uncompressed P-256 public key, then its credential id. */
const passkeyKeyData = (credentialId: Buffer = randomBytes(16)) => Buffer.concat([Buffer.from([0x04]), randomBytes(64), credentialId]);
interface AccountDeployment {
  wasm?: string;
  deployer?: string;
  signers?: xdr.ScVal[];
}
/** A smart account deployed the way /start deploys it, unless told otherwise: one passkey, no policies, at the address its credential id derives. */
function deployAccount({ wasm = SMART_ACCOUNT_WASM, deployer = KIT_DEPLOYER, signers }: AccountDeployment = {}) {
  const credentialId = randomBytes(16);
  const salt = hash(credentialId);
  const deployment = hostFunction(
    Operation.createCustomContract({
      address: new Address(deployer),
      wasmHash: Buffer.from(wasm, "hex"),
      salt,
      constructorArgs: [xdr.ScVal.scvVec(signers ?? [signerOf(WEBAUTHN_VERIFIER, passkeyKeyData(credentialId))]), xdr.ScVal.scvMap([])],
    }),
  );
  return { deployment, creates: contractAddress(deployer, salt) };
}

const signedBy = (signer: string, target = VAULT) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: new Address(signer).toScAddress(), nonce: 1n, signatureExpirationLedger: 100, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation(target, "deposit")),
      subInvocations: [],
    }),
  });
const sourceAccountEntry = () =>
  new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: signedBy(OWNER).rootInvocation });

/** The account a call acts for: a deployment's deployer, or the owner of the vault it calls. */
function actsFor(func: xdr.HostFunction): string {
  if (func.type === "hostFunctionTypeCreateContractV2" && func.createContractV2.contractIdPreimage.type === "contractIdPreimageFromAddress")
    return Address.fromScAddress(func.createContractV2.contractIdPreimage.fromAddress.address).toString();
  const onAccountVault = func.type === "hostFunctionTypeInvokeContract" && Address.fromScAddress(func.invokeContract.contractAddress).toString() === ACCOUNT_VAULT;
  return onAccountVault ? ACCOUNT : OWNER;
}

const request = (func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[] = [signedBy(actsFor(func))]) => ({
  func: func.toXdr("base64"),
  auth: auth.map((entry) => entry.toXdr("base64")),
});

interface Fake {
  chain: FeeRelayChain;
  sent: string[];
  /** The most sends that were ever in flight at once. */
  busiest(): number;
}

function fakeChain(options: { readOnly?: boolean; unverified?: boolean; strangerWiring?: boolean; outcome?: Outcome; maxFee?: bigint; simulation?: string; send?: (assembled: Assembled) => Promise<{ status: string; charged: bigint }> } = {}): Fake {
  const sent: string[] = [];
  let sending = 0;
  let busiest = 0;
  const chain: FeeRelayChain = {
    payer: PAYER,
    wasmOf: async (address) => WASM[address] ?? null,
    vaultOwner: async (vault) => {
      if (options.strangerWiring) throw new RequestError(422, `${vault} uses another pool, token or Circle messenger`);
      return vault === VAULT ? OWNER : ACCOUNT;
    },
    assemble: async (_func, auth) => {
      if (options.simulation) throw new Refused(options.simulation);
      return { hash: randomBytes(32).toString("hex"), maxFee: options.maxFee ?? 300_000n, validUntil: new Date(Date.now() + 60_000), envelope: "", authorizedBy: options.unverified ? [] : auth.flatMap((entry) => entryAddress(entry) ?? []), changes: !options.readOnly };
    },
    send: async (assembled) => {
      sending += 1;
      busiest = Math.max(busiest, sending);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const { status, charged } = options.send ? await options.send(assembled) : { status: "SUCCESS", charged: 200_000n };
        sent.push(assembled.hash);
        return { hash: assembled.hash, status, ledger: 7, charged };
      } finally {
        sending -= 1;
      }
    },
    outcome: async () => options.outcome ?? { status: "pending" },
  };
  return { chain, sent, busiest: () => busiest };
}

async function refusal(promise: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RequestError) return { status: error.status, message: error.message };
    throw error;
  }
  throw new Error("the relay sent it");
}

const isolated = async (caps: Partial<RelayCaps>, fake = fakeChain()) => {
  const own = await temporaryDatabase();
  return { relay: new FeeRelay(own.sql, fake.chain, { ...RELAY_CAPS, ...caps }), fake, own };
};

test("a vault call signed by its owner's address is sent and answered the way the kit reads it", async () => {
  // #given the relay and a deposit into a Veltrin vault, signed by the smart account that owns it
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when it's relayed
  const reply = await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #then it went out once, and the reply carries its hash and status as RelayerClient expects
  assert.deepEqual(reply, { success: true, data: { hash: fake.sent[0], status: "SUCCESS", ledger: 7 } });
});

test("a signed transaction to fee-bump is refused, since only address credentials are sponsored", async () => {
  // #given the kit's other mode, a whole signed transaction
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay({ xdr: "AAAA" }, CLIENT));

  // #then it's refused before anything is read
  assert.equal(refused.status, 400);
});

test("a request whose host function is not XDR is refused", async () => {
  // #given a func that isn't base64 XDR
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay({ func: "not xdr", auth: [] }, CLIENT));

  // #then it's refused as unreadable
  assert.deepEqual(refused, { status: 400, message: "func or an auth entry is not valid XDR" });
});

test("a request carrying more than eight auth entries is refused", async () => {
  // #given nine auth entries
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when they're relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit"), Array.from({ length: 9 }, () => signedBy(OWNER))), CLIENT));

  // #then it's refused
  assert.equal(refused.status, 400);
});

test("an auth entry that would run on the fee account's own authority is refused", async () => {
  // #given a vault call whose auth entry uses the transaction source's credentials
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit"), [sourceAccountEntry()]), CLIENT));

  // #then it's refused and nothing is sent
  assert.deepEqual([refused.status, fake.sent.length], [403, 0]);
});

test("an auth entry signed by the fee account's address is refused", async () => {
  // #given an address credential naming the fee account itself
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit"), [signedBy(PAYER)]), CLIENT));

  // #then it's refused
  assert.deepEqual(refused, { status: 403, message: "no auth entry may be signed by the fee account" });
});

test("uploading code is refused, since only calls and deployments are sponsored", async () => {
  // #given a wasm upload
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.from("wasm"))), CLIENT));

  // #then it's refused
  assert.equal(refused.status, 403);
});

test("a call into a contract that runs other code is refused", async () => {
  // #given a call into a contract that is neither a Veltrin vault nor a supported smart account
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(call(OTHER, "transfer")), CLIENT));

  // #then it's refused
  assert.deepEqual(refused, { status: 403, message: "only Veltrin's vault and smart account code are sponsored" });
});

test("a smart account's USDC transfer into its own vault is sent, since that's how a passkey account adds cash", async () => {
  // #given a passkey account moving USDC into the vault it owns
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when it's relayed
  await relay.relay(request(usdc("transfer", ACCOUNT, ACCOUNT_VAULT), [signedBy(ACCOUNT, STELLAR.usdc)]), CLIENT);

  // #then it went out once
  assert.equal(fake.sent.length, 1);
});

test("a smart account's USDC transfer to anywhere but its own vault is refused", async () => {
  // #given a passkey account sending USDC to another Veltrin vault
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(usdc("transfer", ACCOUNT, VAULT), [signedBy(ACCOUNT, STELLAR.usdc)]), CLIENT));

  // #then it's refused
  assert.deepEqual(refused, { status: 403, message: "the only USDC call sponsored is a smart account's transfer into its own Veltrin vault" });
});

test("a USDC transfer from an address that isn't a smart account is refused", async () => {
  // #given USDC moving from a contract that runs other code into the vault its address would own
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(usdc("transfer", OTHER, vaultOf(OTHER)), [signedBy(OTHER, STELLAR.usdc)]), CLIENT));

  // #then it's refused
  assert.equal(refused.status, 403);
});

test("a USDC call other than a transfer is refused", async () => {
  // #given a passkey account approving its vault to spend its USDC
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(usdc("approve", ACCOUNT, ACCOUNT_VAULT), [signedBy(ACCOUNT, STELLAR.usdc)]), CLIENT));

  // #then it's refused
  assert.equal(refused.status, 403);
});

test("cash added to a vault counts against that vault's hourly limit", async () => {
  // #given one sponsored transaction an hour per contract, already used by the account's vault
  const { relay, own } = await isolated({ perContractPerHour: 1 });
  await relay.relay(request(call(ACCOUNT_VAULT, "deposit")), CLIENT);

  // #when the account adds cash to it
  const refused = await refusal(relay.relay(request(usdc("transfer", ACCOUNT, ACCOUNT_VAULT), [signedBy(ACCOUNT, STELLAR.usdc)]), CLIENT));

  // #then it's refused for that vault
  assert.equal(refused.status, 429);
  await own.drop();
});

test("a smart account's XLM deposit into its own vault is sent, with the XLM transfer it authorizes inside it", async () => {
  // #given the deposit as a passkey account signs it: the vault call, and under it the vault taking the account's XLM
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);
  const deposit = new xdr.SorobanAuthorizationEntry({
    credentials: signedBy(ACCOUNT).credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation(ACCOUNT_VAULT, "deposit")),
      subInvocations: [
        new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(assetCall(STELLAR.xlm, "transfer", ACCOUNT, ACCOUNT_VAULT)),
          subInvocations: [],
        }),
      ],
    }),
  });

  // #when it's relayed
  await relay.relay(request(call(ACCOUNT_VAULT, "deposit"), [deposit]), CLIENT);

  // #then it went out once
  assert.equal(fake.sent.length, 1);
});

test("a call straight to the XLM contract is refused with a 403 saying how XLM goes into a vault", async () => {
  // #given a passkey account sending XLM to its vault without the vault's deposit
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(onAsset(STELLAR.xlm, "transfer", ACCOUNT, ACCOUNT_VAULT), [signedBy(ACCOUNT, STELLAR.xlm)]), CLIENT));

  // #then it's refused with where XLM does go in
  assert.deepEqual(refused, {
    status: 403,
    message: "a call straight to the XLM contract isn't sponsored. XLM goes into a vault through the vault's own deposit, which is",
  });
});

test("a call on another asset's contract is refused with a 403 naming it, never an internal error", async () => {
  // #given a transfer on the contract of an asset Veltrin doesn't use, which runs no wasm
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(onAsset(OTHER_ASSET, "transfer", ACCOUNT, ACCOUNT_VAULT), [signedBy(ACCOUNT, OTHER_ASSET)]), CLIENT));

  // #then it's refused, saying what the relay pays for
  assert.deepEqual(refused, {
    status: 403,
    message: `${OTHER_ASSET} is the contract of an asset Veltrin doesn't use. The fee relay pays only for XLM and USDC moving through Veltrin's vaults`,
  });
});

test("a call into an address with no contract is refused as not found", async () => {
  // #given a call into an address nothing is deployed at
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(call(contract(), "deposit")), CLIENT));

  // #then it's refused as missing
  assert.equal(refused.status, 404);
});

test("a smart account's execute is refused, and a change to its signers is sent", async () => {
  // #given a smart account asked to execute an arbitrary call, then to add a signer
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when both are relayed
  const refused = await refusal(relay.relay(request(call(ACCOUNT, "execute"), [signedBy(ACCOUNT, ACCOUNT)]), CLIENT));
  await relay.relay(request(call(ACCOUNT, "add_signer"), [signedBy(ACCOUNT, ACCOUNT)]), CLIENT);

  // #then execute is refused and only the signer change went out
  assert.deepEqual([refused.status, fake.sent.length], [403, 1]);
});

test("taking a policy off a smart account's rule is refused, and removing the whole rule is sent", async () => {
  // #given a smart account asked to remove only a rule's policy, then to remove the rule
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when both are relayed
  const refused = await refusal(relay.relay(request(call(ACCOUNT, "remove_policy"), [signedBy(ACCOUNT, ACCOUNT)]), CLIENT));
  await relay.relay(request(call(ACCOUNT, "remove_context_rule"), [signedBy(ACCOUNT, ACCOUNT)]), CLIENT);

  // #then the policy's removal is refused and only the rule's removal went out
  assert.deepEqual([refused.status, fake.sent.length], [403, 1]);
});

test("a smart account's upgrade is refused", async () => {
  // #given a smart account asked to replace its own code
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(call(ACCOUNT, "upgrade"), [signedBy(ACCOUNT, ACCOUNT)]), CLIENT));

  // #then it's refused
  assert.equal(refused.status, 403);
});

test("deploying the supported smart account code is sent, and deploying other code is refused", async () => {
  // #given a smart account deployment and a deployment of some other code
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when both are relayed
  await relay.relay(request(deployAccount().deployment), CLIENT);
  const refused = await refusal(relay.relay(request(deployAccount({ wasm: "cd".repeat(32) }).deployment), CLIENT));

  // #then only the smart account went out
  assert.deepEqual([fake.sent.length, refused.status], [1, 403]);
});

test("a vault is deployed only exactly as Veltrin deploys it, at its owner's address with its config", async () => {
  // #given the owner's vault deployment, and the same code deployed with another salt
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);
  const elsewhere = hostFunction(Operation.createCustomContract({ address: new Address(OWNER), wasmHash: Buffer.from(VAULT_WASM, "hex"), salt: randomBytes(32) }));

  // #when both are relayed
  await relay.relay(request(hostFunction(deployVaultOperation(OWNER))), CLIENT);
  const refused = await refusal(relay.relay(request(elsewhere), CLIENT));

  // #then only Veltrin's own deployment went out
  assert.deepEqual([fake.sent.length, refused.status], [1, 403]);
});

test("a request the network would refuse in simulation is refused with the network's reason", async () => {
  // #given a chain whose simulation fails with a contract error
  const relay = new FeeRelay(sql, fakeChain({ simulation: "HostError: Error(Contract, #12)" }).chain);

  // #when a vault call is relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "withdraw")), CLIENT));

  // #then the contract error is passed on, not hidden
  assert.deepEqual(refused, { status: 422, message: "the network would refuse this: HostError: Error(Contract, #12)" });
});

test("a transaction that would cost more than the cap for one transaction is refused and never booked", async () => {
  // #given a simulation that puts the fee at 1.5 XLM against a 1 XLM cap
  const { relay, fake, own } = await isolated({}, fakeChain({ maxFee: 15_000_000n }));

  // #when a vault call is relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit")), CLIENT));

  // #then it's refused, nothing went out and nothing counts against the day
  assert.deepEqual([refused.status, fake.sent.length, (await sponsoredToday(own.sql, new Date())).count], [422, 0, 0]);
  await own.drop();
});

test("once the day's fee allowance is spent, the next request is refused", async () => {
  // #given a day's allowance that fits one transaction
  const { relay, own } = await isolated({ perDay: 400_000n });
  await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #when a second is relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit")), CLIENT));

  // #then it's refused for the day
  assert.deepEqual(refused, { status: 429, message: "Veltrin's fee account has spent today's allowance. Try again tomorrow" });
  await own.drop();
});

test("once one contract reaches its hourly count, its next request is refused", async () => {
  // #given one sponsored transaction an hour per contract, already used by the vault
  const { relay, own } = await isolated({ perContractPerHour: 1 });
  await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #when the vault asks again
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit")), CLIENT));

  // #then it's refused for that contract
  assert.equal(refused.status, 429);
  await own.drop();
});

test("once the hourly count for all contracts is reached, any request is refused", async () => {
  // #given one sponsored transaction an hour in all, already used
  const { relay, own } = await isolated({ perHour: 1 });
  await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #when a smart account asks
  const refused = await refusal(relay.relay(request(call(ACCOUNT, "add_signer"), [signedBy(ACCOUNT, ACCOUNT)]), CLIENT));

  // #then it's refused for the hour
  assert.deepEqual(refused, { status: 429, message: "Veltrin's fee account is at its hourly limit. Try again in a few minutes" });
  await own.drop();
});

test("a transaction the network never accepted costs nothing against the day", async () => {
  // #given a chain that rejects the first send and accepts the next, with room for one transaction a day
  let sends = 0;
  const flaky = fakeChain({
    send: async () => {
      sends += 1;
      if (sends === 1) throw new SubmissionRejected("txBadSeq");
      return { status: "SUCCESS", charged: 200_000n };
    },
  });
  const { relay, own } = await isolated({ perDay: 400_000n }, flaky);

  // #when a call is relayed twice
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit")), CLIENT));
  const reply = await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #then the first is refused as not accepted and the second still fits
  assert.deepEqual([refused.status, reply.success], [502, true]);
  await own.drop();
});

test("a transaction that failed on the ledger is refused, and the fee it was charged counts", async () => {
  // #given a chain where the transaction lands and fails, charged 0.03 XLM
  const { relay, own } = await isolated({}, fakeChain({ send: async () => ({ status: "FAILED", charged: 300_000n }) }));

  // #when a call is relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "repay")), CLIENT));

  // #then it's refused with its hash, and the day counts what it cost
  assert.deepEqual([refused.status, (await sponsoredToday(own.sql, new Date())).stroops], [422, 300_000n]);
  await own.drop();
});

test("a transaction accepted but not yet in a ledger is answered as pending and stays booked", async () => {
  // #given a chain that accepts the transaction and sees no ledger include it in time
  const { relay, own } = await isolated({}, fakeChain({ send: async () => { throw new Unconfirmed("unresolved"); } }));

  // #when a call is relayed
  const reply = await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #then it's pending, and its most possible fee still counts
  assert.deepEqual([reply.data.status, (await sponsoredToday(own.sql, new Date())).stroops], ["PENDING", 300_000n]);
  await own.drop();
});

test("requests that arrive together are sent one at a time, so the fee account's sequence never clashes", async () => {
  // #given the relay
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when three vault calls arrive at once
  await Promise.all([1, 2, 3].map(() => relay.relay(request(call(VAULT, "deposit")), CLIENT)));

  // #then all three went out, never two at the same time
  assert.deepEqual([fake.sent.length, fake.busiest()], [3, 1]);
});

test("a smart account the relay deploys is recorded at the address the deployment creates", async () => {
  // #given a smart account deployment the way /start makes one
  const { deployment, creates } = deployAccount();
  const relay = new FeeRelay(sql, fakeChain().chain);

  // #when it's relayed
  await relay.relay(request(deployment), CLIENT);

  // #then the relay knows it deployed the contract at that deployer and salt's address
  assert.equal(await deployedBySponsor(sql, creates), true);
});

test("an account deployment with a signer beside the passkey is refused, so no one can be born holding someone's account", async () => {
  // #given the passkey and someone else's Ed25519 key in the constructor
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);
  const { deployment } = deployAccount({ signers: [signerOf(WEBAUTHN_VERIFIER, passkeyKeyData()), signerOf(ED25519_VERIFIER, randomBytes(32))] });

  // #when it's relayed
  const refused = await refusal(relay.relay(request(deployment), CLIENT));

  // #then it's refused naming the extra signer, and nothing went out
  assert.deepEqual(
    [refused.status, refused.message, fake.sent.length],
    [403, "only an account made the way /start makes it is sponsored, and this one isn't: its constructor holds 2 signers, not the one passkey /start puts there", 0],
  );
});

test("an account deployment by any deployer but the kit's is refused", async () => {
  // #given the account code deployed from OWNER
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when it's relayed
  const refused = await refusal(relay.relay(request(deployAccount({ deployer: Keypair.random().publicKey() }).deployment), CLIENT));

  // #then it's refused, and nothing went out
  assert.deepEqual([refused.status, fake.sent.length], [403, 0]);
});

test("other work on the fee account never runs while a relayed transaction is being sent", async () => {
  // #given a relay whose sends take a moment, and a log of when each piece of work starts and ends
  const events: string[] = [];
  const slow = async (label: string) => {
    events.push(`${label} starts`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    events.push(`${label} ends`);
  };
  const relay = new FeeRelay(sql, fakeChain({ send: async () => (await slow("send"), { status: "SUCCESS", charged: 1n }) }).chain);

  // #when a relayed call and other fee account work start together
  await Promise.all([relay.relay(request(call(VAULT, "deposit")), CLIENT), relay.serially(() => slow("other"))]);

  // #then each one ended before the other started
  assert.ok(["send starts,send ends,other starts,other ends", "other starts,other ends,send starts,send ends"].includes(events.join(",")), events.join(", "));
});

test("a vault's borrow sent straight to /relay is refused, whichever call carries it, since no quote checked its prices", async () => {
  // #given the relay and the three vault calls that borrow
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);
  const borrowing = ["borrow", "borrow_and_pay_out", "sell_and_pay_out"];

  // #when each is relayed
  const refused = await Promise.all(borrowing.map((method) => refusal(relay.relay(request(call(VAULT, method)), CLIENT))));

  // #then each is refused with the reason, and nothing went out
  assert.deepEqual(
    [refused.map(({ status, message }) => `${status} ${message}`), fake.sent.length],
    [borrowing.map(() => "403 borrowing is sponsored only as part of a quoted payment, which checks prices first. Ask for a quote and pay it"), 0],
  );
});

test("a borrow inside a quoted payment is still sent, since the payment path checked its prices first", async () => {
  // #given the relay
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);

  // #when the payment path sponsors a borrow_and_pay_out
  await relay.sponsor(call(VAULT, "borrow_and_pay_out"), [signedBy(OWNER)]);

  // #then it went out
  assert.equal(fake.sent.length, 1);
});

test("a client that has had its new accounts for the day is refused another, and nothing goes out", async () => {
  // #given one client that has had its three accounts today
  const fake = fakeChain();
  const relay = new FeeRelay(sql, fake.chain);
  const client = "198.51.100.10";
  for (let made = 0; made < RELAY_CAPS.accountsPerClientPerDay; made += 1) await relay.relay(request(deployAccount().deployment), client);

  // #when it asks for a fourth
  const refused = await refusal(relay.relay(request(deployAccount().deployment), client));

  // #then it's told to come back tomorrow, and only the three went out
  assert.deepEqual([refused.status, fake.sent.length], [429, RELAY_CAPS.accountsPerClientPerDay]);
});

test("one client using up its new accounts leaves another client's untouched", async () => {
  // #given a relay where one client has had its one account for the day
  const relay = new FeeRelay(sql, fakeChain().chain, { ...RELAY_CAPS, accountsPerClientPerDay: 1 });
  await relay.relay(request(deployAccount().deployment), "198.51.100.11");

  // #when another client asks for one
  const sent = await relay.relay(request(deployAccount().deployment), "198.51.100.12");

  // #then it gets it
  assert.equal(sent.success, true);
});

test("an account deployment that fails doesn't use up the client's allowance", async () => {
  // #given a relay that allows one account a day, whose first deployment the network rejects
  let failures = 1;
  const fake = fakeChain({ send: async () => (failures-- > 0 ? { status: "FAILED", charged: 100n } : { status: "SUCCESS", charged: 200_000n }) });
  const relay = new FeeRelay(sql, fake.chain, { ...RELAY_CAPS, accountsPerClientPerDay: 1 });
  const client = "198.51.100.13";
  await refusal(relay.relay(request(deployAccount().deployment), client));

  // #when the client tries again
  const sent = await relay.relay(request(deployAccount().deployment), client);

  // #then the second one goes through
  assert.equal(sent.success, true);
});

test("accounts made through the kit's shared deployer each count against their own address, so one busy hour doesn't stop the next visitor", async () => {
  // #given one sponsored transaction an hour per contract, used by one account deployment
  const { relay, own } = await isolated({ perContractPerHour: 1 });
  await relay.relay(request(deployAccount().deployment), "198.51.100.14");

  // #when another visitor's account is deployed through the same deployer
  const sent = await relay.relay(request(deployAccount().deployment), "198.51.100.15");

  // #then it goes through
  assert.equal(sent.success, true);
  await own.drop();
});

test("a send that fails without the network's answer is reported as pending, never as nothing changed", async () => {
  // #given an RPC that drops the connection after it may have passed the transaction on
  const { relay, own } = await isolated({}, fakeChain({ send: async () => { throw new Error("Request failed with status code 503"); } }));

  // #when a call is relayed
  const reply = await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #then it's pending, and its booking stays
  assert.deepEqual([reply.data.status, (await sponsoredToday(own.sql, new Date())).count], ["PENDING", 1]);
  await own.drop();
});

/** A relay with one call the network never answered for, looked at two minutes later. */
async function unanswered(outcome: Outcome) {
  const made = await isolated({}, fakeChain({ outcome, send: async () => { throw new Unconfirmed("unresolved"); } }));
  await made.relay.relay(request(call(VAULT, "deposit")), CLIENT);
  const later = new Date(Date.now() + 120_000);
  await made.relay.resolve(later);
  const { stroops, count } = await sponsoredToday(made.own.sql, later);
  await made.own.drop();
  return { stroops, count };
}

test("an unanswered transaction that landed is settled with what the ledger charged", async () => {
  // #given a pending call that landed for 0.02 XLM
  // #when the relay looks it up after its time bound
  const today = await unanswered({ status: "landed", ledger: 9, charged: 200_000n });

  // #then the day counts what it cost
  assert.deepEqual(today, { stroops: 200_000n, count: 1 });
});

test("an unanswered transaction that never landed gives its booking back once its time bound passed", async () => {
  // #given a pending call no ledger included
  // #when the relay looks it up after its time bound
  const today = await unanswered({ status: "expired" });

  // #then the day no longer counts it
  assert.deepEqual(today, { stroops: 0n, count: 0 });
});

test("an unanswered transaction stays booked while nobody can say what became of it", async () => {
  // #given a pending call the node can't place yet
  // #when the relay looks it up
  const today = await unanswered({ status: "pending" });

  // #then its most possible fee still counts
  assert.deepEqual(today, { stroops: 300_000n, count: 1 });
});

test("a call to a vault wired to a stranger's contracts is refused, though the vault runs Veltrin's code", async () => {
  // #given a vault on Veltrin's code whose config names other contracts
  const fake = fakeChain({ strangerWiring: true });
  const relay = new FeeRelay(sql, fake.chain);

  // #when its owner's call is relayed
  const refused = await refusal(relay.relay(request(call(VAULT, "deposit")), CLIENT));

  // #then it's refused, and nothing went out
  assert.deepEqual([refused.status, fake.sent.length], [422, 0]);
});

/** What a refused call got, and how many transactions its vault's hour counts. */
async function bookedAfter(fake: Fake, auth: xdr.SorobanAuthorizationEntry[], method = "config") {
  const { relay, own } = await isolated({}, fake);
  const { status } = await refusal(relay.relay(request(call(VAULT, method), auth), CLIENT));
  const { count } = await sponsoredToday(own.sql, new Date());
  await own.drop();
  return { status, count, sent: fake.sent.length };
}

test("a call nobody signed is refused before it's booked, so it can't use up a vault's hour", async () => {
  // #given a read of someone's vault with no auth entries
  // #when it's relayed
  const outcome = await bookedAfter(fakeChain({ readOnly: true, unverified: true }), []);

  // #then it's refused, unbooked and unsent
  assert.deepEqual(outcome, { status: 403, count: 0, sent: 0 });
});

test("a vault call signed by someone other than its owner is refused before it's booked", async () => {
  // #given a stranger's own valid signature on a call to someone's vault
  // #when it's relayed
  const outcome = await bookedAfter(fakeChain(), [signedBy(OTHER)], "allocate");

  // #then it's refused, unbooked and unsent
  assert.deepEqual(outcome, { status: 403, count: 0, sent: 0 });
});

test("a call that changes nothing is refused before it's booked, whoever signed it", async () => {
  // #given a read carrying an entry in the owner's name
  // #when it's relayed
  const outcome = await bookedAfter(fakeChain({ readOnly: true }), [signedBy(OWNER)]);

  // #then it's refused, unbooked and unsent
  assert.deepEqual(outcome, { status: 403, count: 0, sent: 0 });
});

test("an entry in the owner's name that the network never checked doesn't count as the owner's signature", async () => {
  // #given a call that changes the vault without asking its owner, with a forged entry beside it
  // #when it's relayed
  const outcome = await bookedAfter(fakeChain({ unverified: true }), [signedBy(OWNER)], "allocate");

  // #then it's refused, unbooked and unsent
  assert.deepEqual(outcome, { status: 403, count: 0, sent: 0 });
});

test("an account someone else deployed first, so the relay's own deployment failed, isn't one the relay made", async () => {
  // #given a relayed deployment that lands and fails, because its address was already taken
  const { deployment, creates } = deployAccount();
  const relay = new FeeRelay(sql, fakeChain({ send: async () => ({ status: "FAILED", charged: 100n }) }).chain);

  // #when it's relayed
  await refusal(relay.relay(request(deployment), "198.51.100.16"));

  // #then that account can't ask for starter XLM as one made on /start
  assert.equal(await deployedBySponsor(sql, creates), false);
});

test("a relayed request can be found again by its digest, so a sender that lost the answer learns the hash", async () => {
  // #given a request the relay sent
  const fake = fakeChain();
  const asked = request(call(VAULT, "repay"));
  await new FeeRelay(sql, fake.chain).relay(asked, CLIENT);

  // #when its sender looks it up by what it posted
  const hash = await transactionFor(sql, requestDigest(asked.func, asked.auth));

  // #then it's the transaction that went out
  assert.equal(hash, fake.sent[0]);
});

test("a client that has had its new accounts for the day is told so before it makes a passkey", async () => {
  // #given a relay that allows one account a day, already used
  const relay = new FeeRelay(sql, fakeChain().chain, { ...RELAY_CAPS, accountsPerClientPerDay: 1 });
  await relay.relay(request(deployAccount().deployment), "198.51.100.17");

  // #when the page asks whether another would be paid for
  const reason = await relay.newAccountRefusal("198.51.100.17");

  // #then it hears why not
  assert.match(reason ?? "", /new accounts a day for each connection/);
});

test("asking whether a new account would be paid for uses up nothing", async () => {
  // #given a relay that allows one account a day
  const { relay, own } = await isolated({ accountsPerClientPerDay: 1 });

  // #when a client asks twice
  const asked = [await relay.newAccountRefusal(CLIENT), await relay.newAccountRefusal(CLIENT)];

  // #then it's still welcome
  assert.deepEqual(asked, [null, null]);
  await own.drop();
});

test("a new account is refused ahead of time while the fee account is at its hourly limit", async () => {
  // #given one sponsored transaction an hour in all, already used
  const { relay, own } = await isolated({ perHour: 1 });
  await relay.relay(request(call(VAULT, "deposit")), CLIENT);

  // #when someone asks for a new account
  const reason = await relay.newAccountRefusal("198.51.100.18");

  // #then it hears the fee account is busy
  assert.equal(reason, "Veltrin's fee account is at its hourly limit. Try again in a few minutes");
  await own.drop();
});
