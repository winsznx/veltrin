import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, mock, test } from "node:test";
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { connectWallet, signTransaction, TESTNET_PASSPHRASE } from "./wallet.ts";

// The wallets' own packages only load through a bundler, and no test here needs one.
registerHooks({
  load: (url, context, nextLoad) => (url.endsWith("/wallet-modules.ts") ? { format: "module", source: "export const walletModules = () => [];", shortCircuit: true } : nextLoad(url, context)),
});

afterEach(() => mock.restoreAll());

/** The kit as a wallet that says it's on `passphrase`, or won't say when it's null. */
function walletOn(passphrase: string | null): { signed: () => number } {
  mock.method(StellarWalletsKit, "init", () => undefined);
  mock.method(StellarWalletsKit, "setWallet", () => undefined);
  mock.method(StellarWalletsKit, "getNetwork", () => (passphrase === null ? Promise.reject(new Error("not supported")) : Promise.resolve({ network: "", networkPassphrase: passphrase })));
  const sign = mock.method(StellarWalletsKit, "signTransaction", () => Promise.resolve({ signedTxXdr: "signed" }));
  return { signed: () => sign.mock.callCount() };
}

test("a wallet on mainnet is never asked to sign", async () => {
  // #given a wallet that says it's on the public network
  const wallet = walletOn("Public Global Stellar Network ; September 2015");
  await assert.rejects(signTransaction("freighter", "tx", "G"), { message: "Your wallet is set to another network. Switch it to Testnet and sign again." });
  // #then its prompt never opened
  assert.equal(wallet.signed(), 0);
});

for (const [what, passphrase] of [["says it's on testnet", TESTNET_PASSPHRASE], ["can't say which network it's on", null]] as const)
  test(`a wallet that ${what} signs`, async () => {
    // #given that wallet
    walletOn(passphrase);
    // #then its signature comes back
    assert.equal(await signTransaction("freighter", "tx", "G"), "signed");
  });

test("a wallet closed while connecting says nothing was sent", async () => {
  // #given an owner who turns the connection down
  walletOn(TESTNET_PASSPHRASE);
  mock.method(StellarWalletsKit, "fetchAddress", () => Promise.reject({ code: -4, message: "The user rejected this request." }));
  // #then the message is ours
  await assert.rejects(connectWallet("freighter"), { message: "You closed the wallet without signing. Nothing was sent." });
});
