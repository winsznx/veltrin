/**
 * Fetches the third-party contracts the vault's tests run as they are deployed on Stellar testnet,
 * by wasm hash, into target/testnet-wasm. A file already there is kept only if its hash matches,
 * so the tests always run exactly the pinned code. Nothing here is committed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface Pinned {
  file: string;
  hash: string;
  /** The testnet contract running this code when it was pinned. */
  contract: string;
}

const PINNED: Pinned[] = [
  { file: "blend-pool.wasm", hash: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e", contract: "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW" },
  { file: "blend-oracle.wasm", hash: "66c0b87b5eb481be594175d59e66ec9a9ac8945be0fec4e09f6c28bf7a1708be", contract: "CCBTMXJW4BCEX2YCCOHQ5RX2C5CS6U4FZAYXFAL7LCB7GSAIHYVW4QLE" },
  { file: "cctp-token-messenger-minter.wasm", hash: "a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe", contract: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP" },
  { file: "cctp-message-transmitter.wasm", hash: "8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614", contract: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY" },
];

const DIR = join(import.meta.dirname, "..", "target", "testnet-wasm");
const sha256 = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

mkdirSync(DIR, { recursive: true });
for (const { file, hash, contract } of PINNED) {
  const path = join(DIR, file);
  if (existsSync(path) && sha256(path) === hash) continue;
  execFileSync("stellar", ["contract", "fetch", "--wasm-hash", hash, "--network", "testnet", "--out-file", path], { stdio: "inherit" });
  const fetched = sha256(path);
  if (fetched !== hash) {
    console.error(`${file}: testnet returned code with hash ${fetched}, not the pinned ${hash} that ${contract} ran`);
    process.exit(1);
  }
  console.log(`${file}: fetched ${hash}`);
}
