import { execFileSync } from "node:child_process";

const REQUIRED = "30.0.1";
const INSTALL = `cargo install --locked stellar-cli@${REQUIRED}, or download it from https://github.com/stellar/stellar-cli/releases/tag/v${REQUIRED}`;

function installedVersion(): string | undefined {
  try {
    return execFileSync("stellar", ["--version"], { encoding: "utf8" }).match(/^stellar (\S+)/)?.[1];
  } catch {
    return undefined;
  }
}

const found = installedVersion();
if (found !== REQUIRED) {
  console.error(`Stellar CLI ${REQUIRED} is required, found ${found ?? "none"}. Install it with ${INSTALL}`);
  process.exit(1);
}
