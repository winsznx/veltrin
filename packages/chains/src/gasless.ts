import { encodePacked, hexToBigInt, http, maxUint256, parseAbi, createClient, rpcSchema, type Call, type Hex } from "viem";
import { createBundlerClient, toSimple7702SmartAccount, type SmartAccount } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { evmClient } from "./evm.ts";
import { EVM_CHAINS, type EvmChain } from "./registry.ts";

/** Circle's permissionless paymaster for EntryPoint v0.8, which charges gas in USDC. */
const PAYMASTER = "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966";
/** Pimlico's public bundler, which serves every testnet in the registry. */
export const pimlicoBundler = (chain: EvmChain): string => `https://public.pimlico.io/v2/${chain.chainId}/rpc`;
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
    message: { owner: account.address, spender: PAYMASTER, value: GAS_BUDGET, nonce, deadline: maxUint256 },
  });
}

/**
 * Sends `calls` on `chain` from the key's own address, paying gas in USDC. Returns the transaction hash.
 * Gas prices always come from Pimlico. `bundlerUrl` only changes who is asked to include the operation.
 */
export async function sendPayingGasInUsdc(
  privateKey: Hex,
  calls: Call[],
  chain: EvmChain = EVM_CHAINS["base-sepolia"],
  bundlerUrl: string = pimlicoBundler(chain),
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
          paymaster: PAYMASTER,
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
  const operation = await bundler.sendUserOperation({ calls, ...(authorization && { authorization }) });
  const { receipt, success } = await bundler.waitForUserOperationReceipt({ hash: operation, timeout: RECEIPT_TIMEOUT_MS });
  if (!success) throw new Error(`user operation ${operation} reverted in ${receipt.transactionHash}`);
  return receipt.transactionHash;
}

