/**
 * Fetches the third-party contracts the vault's and the vault policy's tests run as they are
 * deployed on Stellar testnet, by wasm hash, into target/testnet-wasm. A file already there is
 * kept only if its hash matches, so the tests always run exactly the pinned code. Nothing here
 * is committed.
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
  { file: "blend-pool.wasm", hash: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e", contract: "CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM" },
  { file: "blend-oracle.wasm", hash: "66c0b87b5eb481be594175d59e66ec9a9ac8945be0fec4e09f6c28bf7a1708be", contract: "CCBTMXJW4BCEX2YCCOHQ5RX2C5CS6U4FZAYXFAL7LCB7GSAIHYVW4QLE" },
  { file: "blend-pool-factory-v2.1.wasm", hash: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9", contract: "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS" },
  { file: "blend-backstop-v2.1.wasm", hash: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2", contract: "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI" },
  { file: "blend-emitter-v1.wasm", hash: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89", contract: "CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6" },
  { file: "blend-comet-v2.1.wasm", hash: "d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687", contract: "CBHZQXQFXPSQSG7DP5GKM6WQ6GOLNDKJNDY2OCPU3GDFE27OXUF6JIBV" },
  { file: "cctp-token-messenger-minter.wasm", hash: "a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe", contract: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP" },
  { file: "cctp-message-transmitter.wasm", hash: "8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614", contract: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY" },
  { file: "smart-account.wasm", hash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1", contract: "CAE2MV4VPVCE4PNBMHWF3SJI6EZ3UNOG7EXK4XJ63GSXPXZOZQ6MUCKN" },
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
