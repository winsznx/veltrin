import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { balances, connectEvm, EvmError, sendAndWait, switchTo, usdcUnits, type Eip1193, type EvmNetwork } from "./evm.ts";

afterEach(() => mock.restoreAll());

const BASE: EvmNetwork = { name: "Base Sepolia", chainId: 84532, rpcUrl: "https://sepolia.base.org", explorer: "https://sepolia.basescan.org", gas: { name: "Ether", symbol: "ETH", decimals: 18 } };
const HASH = `0x${"ab".repeat(32)}`;
const failure = (code: number, message = "no") => Object.assign(new Error(message), { code });

/** A wallet that answers each method from `answers` and keeps the methods it was asked. */
function wallet(answers: Record<string, (params?: unknown[]) => unknown>): Eip1193 & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    request: async ({ method, params }) => {
      asked.push(method);
      const answer = answers[method];
      if (!answer) throw failure(-32601, `${method} not supported`);
      return answer(params);
    },
  };
}

test("closing the wallet reads as nothing sent", async () => {
  // #given a payer who closes the connect prompt
  const provider = wallet({ eth_requestAccounts: () => { throw failure(4001); } });
  // #then the message says so
  await assert.rejects(connectEvm(provider), { message: "You closed the wallet without sending. Nothing was sent." });
});

test("a wallet already on the chain isn't asked to switch", async () => {
  // #given a wallet on Base Sepolia
  const provider = wallet({ eth_chainId: () => "0x14A34" });
  // #when it's moved there
  await switchTo(provider, BASE);
  // #then it's only asked where it is
  assert.deepEqual(provider.asked, ["eth_chainId"]);
});

test("a chain the wallet doesn't know is added to it", async () => {
  // #given a wallet on Ethereum that has never heard of Base Sepolia
  let chain = "0x1";
  const provider = wallet({
    eth_chainId: () => chain,
    wallet_switchEthereumChain: () => { throw failure(4902); },
    wallet_addEthereumChain: () => { chain = "0x14a34"; return null; },
  });
  // #when it's moved there
  await switchTo(provider, BASE);
  // #then the chain was added
  assert.ok(provider.asked.includes("wallet_addEthereumChain"));
});

test("a wallet that says yes and stays where it was is refused before any payment", async () => {
  // #given a wallet that accepts the switch and doesn't move
  const provider = wallet({ eth_chainId: () => "0x1", wallet_switchEthereumChain: () => null });
  // #then the payer is told
  await assert.rejects(switchTo(provider, BASE), { message: "The wallet is still on another network. Switch it to Base Sepolia and try again." });
});

test("an address that never held USDC reads as zero", async () => {
  // #given a node that answers an empty result
  const provider = wallet({ eth_call: () => "0x", eth_getBalance: () => "0x0" });
  // #then both balances are zero
  assert.deepEqual(await balances(provider, "0x036CbD53842c5426634e7929541eC2318f3dCF7e", BASE.rpcUrl), { usdc: 0n, gas: 0n });
});

test("a transaction the chain reverted is an error, never a payment", async () => {
  // #given a transaction that was included and failed
  const provider = wallet({ eth_sendTransaction: () => HASH, eth_getTransactionReceipt: () => ({ status: "0x0" }) });
  // #then it's refused with its hash
  await assert.rejects(sendAndWait(provider, BASE, "0x1", { to: "0x2", data: "0x" }), (error) => error instanceof EvmError && error.message.includes(HASH));
});

test("a receipt that can't be read yet doesn't end the wait", async () => {
  // #given a node that fails once, then shows the transaction succeeded
  mock.method(console, "warn", () => undefined);
  mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const provider = wallet({
    eth_sendTransaction: () => HASH,
    eth_getTransactionReceipt: () => {
      reads += 1;
      if (reads === 1) throw failure(-32000, "busy");
      return { status: "0x1" };
    },
  });
  // #when the call is sent
  const sent = sendAndWait(provider, BASE, "0x1", { to: "0x2", data: "0x" });
  await new Promise((resolve) => setImmediate(resolve));
  mock.timers.tick(2_000);
  // #then it ends with the hash
  assert.equal(await sent, HASH);
  mock.timers.reset();
});

test("USDC reads to its six decimals", () => {
  // #then a typed amount becomes exact units
  assert.deepEqual([usdcUnits("5.05"), usdcUnits("1000000"), usdcUnits("0.000001")], [5_050_000n, 1_000_000_000_000n, 1n]);
});
