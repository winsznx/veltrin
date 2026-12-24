import { encodePacked, hexToBigInt, http, maxUint256, parseAbi, createClient, rpcSchema, type Call, type Hex } from "viem";
import { createBundlerClient, toSimple7702SmartAccount, type SmartAccount } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "./base.ts";
import { BASE_SEPOLIA } from "./network.ts";

/** Circle's permissionless paymaster for EntryPoint v0.8, which charges gas in USDC. */
const PAYMASTER = "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966";
const BUNDLER_URL = `https://public.pimlico.io/v2/${base.chain.id}/rpc`;
const PERMIT_MODE = 0;
const GAS_BUDGET = 1_000_000n;
/** The paymaster rejects anything below 35,000. */
const POST_OP_GAS = 40_000n;

/** Pimlico's own gas price method, which viem's bundler schema doesn't list. */
type PimlicoSchema = [
  {
    Method: "pimlico_getUserOperationGasPrice";
    Parameters: [];
    ReturnType: { standard: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } };
  },
];

const pimlico = createClient({ transport: http(BUNDLER_URL), rpcSchema: rpcSchema<PimlicoSchema>() });

const permitAbi = parseAbi([
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function nonces(address owner) view returns (uint256)",
]);

async function signPermit(account: SmartAccount): Promise<Hex> {
  const token = { address: BASE_SEPOLIA.usdc, abi: permitAbi } as const;
  const [name, version, nonce] = await Promise.all([
    base.readContract({ ...token, functionName: "name" }),
    base.readContract({ ...token, functionName: "version" }),
    base.readContract({ ...token, functionName: "nonces", args: [account.address] }),
  ]);
  return account.signTypedData({
    domain: { name, version, chainId: base.chain.id, verifyingContract: BASE_SEPOLIA.usdc },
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

/** Sends `calls` from the key's own address, paying gas in USDC. Returns the transaction hash. */
export async function sendPayingGasInUsdc(privateKey: Hex, calls: Call[]): Promise<Hex> {
  const owner = privateKeyToAccount(privateKey);
  const account = await toSimple7702SmartAccount({ client: base, owner });

  const bundler = createBundlerClient({
    account,
    client: base,
    transport: http(BUNDLER_URL),
    paymaster: {
      async getPaymasterData() {
        const permit = await signPermit(account);
        return {
          paymaster: PAYMASTER,
          paymasterData: encodePacked(
            ["uint8", "address", "uint256", "bytes"],
            [PERMIT_MODE, BASE_SEPOLIA.usdc, GAS_BUDGET, permit],
          ),
          paymasterVerificationGasLimit: 200_000n,
          paymasterPostOpGasLimit: POST_OP_GAS,
          isFinal: true,
        };
      },
    },
    userOperation: {
      async estimateFeesPerGas() {
        const { standard } = await pimlico.request({ method: "pimlico_getUserOperationGasPrice", params: [] });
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
        chainId: base.chain.id,
        nonce: await base.getTransactionCount({ address: owner.address }),
        contractAddress: account.authorization.address,
      });
  const operation = await bundler.sendUserOperation({ calls, ...(authorization && { authorization }) });
  const { receipt, success } = await bundler.waitForUserOperationReceipt({ hash: operation });
  if (!success) throw new Error(`user operation ${operation} reverted in ${receipt.transactionHash}`);
  return receipt.transactionHash;
}

