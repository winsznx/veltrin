/**
 * Stops with one line unless the Stellar CLI on the PATH can build the contracts. Building and testing
 * take any 30.x release. With `--exact`, it wants 30.0.1, the release the deployed code was built with:
 * `stellar contract build` writes its own version into each wasm's `cliver` metadata, so any other
 * release builds different bytes and no hash can match the code on chain.
 */
import { execFileSync } from "node:child_process";

const PINNED = "30.0.1";
const MAJOR = PINNED.split(".")[0];
const INSTALL = `cargo install --locked stellar-cli@${PINNED}, or download it from https://github.com/stellar/stellar-cli/releases/tag/v${PINNED}`;

function installedVersion(): string | undefined {
  try {
    return execFileSync("stellar", ["--version"], { encoding: "utf8" }).match(/^stellar (\S+)/)?.[1];
  } catch {
    return undefined;
  }
}

const exact = process.argv.includes("--exact");
const found = installedVersion();
const accepted = exact ? found === PINNED : found?.split(".")[0] === MAJOR;
if (!accepted) {
  const wanted = exact
    ? `Stellar CLI ${PINNED} exactly is required to build the code that's on chain, since each wasm records the CLI that built it`
    : `Stellar CLI ${MAJOR}.x is required`;
  console.error(`${wanted}, found ${found ?? "none"}. Install it with ${INSTALL}`);
  process.exit(1);
}
