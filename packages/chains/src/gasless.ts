import { encodePacked, hexToBigInt, http, maxUint256, parseAbi, createClient, rpcSchema, BaseError, HttpRequestError, TimeoutError, type Call, type Hex } from "viem";
import {
  createBundlerClient,
  formatUserOperationRequest,
  getUserOperationError,
  toSimple7702SmartAccount,
  type SmartAccount,
} from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { evmClient } from "./evm.ts";
import { CIRCLE_PAYMASTER, PIMLICO_URL } from "./network.ts";
import { EVM_CHAINS, type EvmChain } from "./registry.ts";

export const pimlicoBundler = (chain: EvmChain): string => `${PIMLICO_URL}/v2/${chain.chainId}/rpc`;
const PERMIT_MODE = 0;
/**
 * The most the paymaster may take for gas, six decimals. It charges the real cost and returns
 * the rest, but refuses an operation whose worst case is above this: on Ethereum Sepolia that
 * worst case passed 1 USDC.
 */
const GAS_BUDGET = 2_000_000n;
/** The paymaster rejects anything below 35,000. */
const POST_OP_GAS = 40_000n;
/** Ethereum Sepolia's twelve-second blocks and a busy public bundler can take minutes. */
const RECEIPT_TIMEOUT_MS = 10 * 60_000;
/** Pimlico's public bundler answers 20 requests a minute from one address, and sending the operation takes a few of them. */
const RECEIPT_POLL_MS = 5_000;

/** The operation was sent, or may have been, and the chain hasn't shown it yet. It can still land, so it must not be treated as never sent. */
export class OperationUnconfirmed extends Error {}

/** Whether a failed request may still have reached the bundler: it got no answer, or the answer came from something in front of it. */
export const mayHaveArrived = (error: unknown): boolean => error instanceof TimeoutError || (error instanceof HttpRequestError && (error.status === undefined || error.status >= 500));

/** Pimlico's own gas price method, which viem's bundler schema doesn't list. */
type PimlicoSchema = [
  {
    Method: "pimlico_getUserOperationGasPrice";
    Parameters: [];
    ReturnType: { standard: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } };
  },
];

const pimlico = (chain: EvmChain) => createClient({ transport: http(pimlicoBundler(chain)), rpcSchema: rpcSchema<PimlicoSchema>() });

const permitAbi = parseAbi([
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function nonces(address owner) view returns (uint256)",
]);

async function signPermit(chain: EvmChain, account: SmartAccount): Promise<Hex> {
  const token = { address: chain.usdc, abi: permitAbi } as const;
  const client = evmClient(chain);
  const [name, version, nonce] = await Promise.all([
    client.readContract({ ...token, functionName: "name" }),
    client.readContract({ ...token, functionName: "version" }),
    client.readContract({ ...token, functionName: "nonces", args: [account.address] }),
  ]);
  return account.signTypedData({
    domain: { name, version, chainId: chain.chainId, verifyingContract: chain.usdc },
    types: {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit",
    message: { owner: account.address, spender: CIRCLE_PAYMASTER, value: GAS_BUDGET, nonce, deadline: maxUint256 },
  });
}

const BASIS_POINTS = 10_000n;

/** The bundler's preVerificationGas estimate raised by `bps` basis points of itself, rounded up. */
export const withPreVerificationMargin = (estimate: bigint, bps: number): bigint =>
  (estimate * BigInt(bps) + BASIS_POINTS - 1n) / BASIS_POINTS;

/** The three steps of sending a user operation, kept apart so the margin falls between the first two. */
export interface OperationSteps<Operation extends { preVerificationGas: bigint }> {
  estimate(): Promise<Operation>;
  sign(operation: Operation): Promise<Hex>;
  send(operation: Operation, signature: Hex): Promise<Hex>;
}

/** The preVerificationGas the bundler estimated and the value about to be signed. */
export interface PreVerificationGas {
  estimated: bigint;
  signed: bigint;
}

/** Takes the bundler's estimate, applies the chain's margin, then signs and sends exactly what it signed. */
export async function sendWithMargin<Operation extends { preVerificationGas: bigint }>(
  steps: OperationSteps<Operation>,
  bps: number,
  beforeSigning?: (gas: PreVerificationGas) => void,
): Promise<Hex> {
  const estimated = await steps.estimate();
  const operation = { ...estimated, preVerificationGas: withPreVerificationMargin(estimated.preVerificationGas, bps) };
  beforeSigning?.({ estimated: estimated.preVerificationGas, signed: operation.preVerificationGas });
  return steps.send(operation, await steps.sign(operation));
}

export interface GaslessOptions {
  /** Who is asked to include the operation. Pimlico's public bundler unless named. */
  bundlerUrl?: string;
  /** Sees the preVerificationGas estimate and the padded value before anything is signed. */
  beforeSigning?: (gas: PreVerificationGas) => void;
}

/**
 * Sends `calls` on `chain` from the key's own address, paying gas in USDC. Returns the transaction hash.
 * Throws OperationUnconfirmed once it may have been sent, and any other error only when it was refused or reverted.
 * Gas prices always come from Pimlico. `bundlerUrl` only changes who is asked to include the operation.
 */
export async function sendPayingGasInUsdc(
  privateKey: Hex,
  calls: Call[],
  chain: EvmChain = EVM_CHAINS["base-sepolia"],
  { bundlerUrl = pimlicoBundler(chain), beforeSigning }: GaslessOptions = {},
): Promise<Hex> {
  const owner = privateKeyToAccount(privateKey);
  const client = evmClient(chain);
  const account = await toSimple7702SmartAccount({ client, owner });

  const bundler = createBundlerClient({
    account,
    client,
    transport: http(bundlerUrl),
    paymaster: {
      async getPaymasterData() {
        const permit = await signPermit(chain, account);
        return {
          paymaster: CIRCLE_PAYMASTER,
          paymasterData: encodePacked(
            ["uint8", "address", "uint256", "bytes"],
            [PERMIT_MODE, chain.usdc, GAS_BUDGET, permit],
          ),
          paymasterVerificationGasLimit: 200_000n,
          paymasterPostOpGasLimit: POST_OP_GAS,
          isFinal: true,
        };
      },
    },
    userOperation: {
      async estimateFeesPerGas() {
        const { standard } = await pimlico(chain).request({ method: "pimlico_getUserOperationGasPrice", params: [] });
        return {
          maxFeePerGas: hexToBigInt(standard.maxFeePerGas),
          maxPriorityFeePerGas: hexToBigInt(standard.maxPriorityFeePerGas),
        };
      },
    },
  });

  const authorization = (await account.isDeployed())
    ? undefined
    : await owner.signAuthorization({
        chainId: chain.chainId,
        nonce: await client.getTransactionCount({ address: owner.address }),
        contractAddress: account.authorization.address,
      });
  const operation = await sendWithMargin(
    {
      estimate: () => bundler.prepareUserOperation({ calls, ...(authorization && { authorization }) }),
      sign: (prepared) => account.signUserOperation(prepared),
      async send(prepared, signature) {
        try {
          return await bundler.request(
            { method: "eth_sendUserOperation", params: [formatUserOperationRequest({ ...prepared, signature }), account.entryPoint.address] },
            { retryCount: 0 },
          );
        } catch (error) {
          if (mayHaveArrived(error)) throw new OperationUnconfirmed("the bundler didn't answer, so the operation may have been sent", { cause: error });
          throw error instanceof BaseError ? getUserOperationError(error, { ...prepared, calls, signature }) : error;
        }
      },
    },
    chain.preVerificationGasBps,
    beforeSigning,
  );
  const { receipt, success } = await bundler.waitForUserOperationReceipt({ hash: operation, pollingInterval: RECEIPT_POLL_MS, timeout: RECEIPT_TIMEOUT_MS }).catch((error: unknown) => {
    throw new OperationUnconfirmed(`user operation ${operation} was sent and isn't confirmed yet`, { cause: error });
  });
  if (!success) throw new Error(`user operation ${operation} reverted in ${receipt.transactionHash}`);
  return receipt.transactionHash;
}

