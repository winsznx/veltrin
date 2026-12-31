/**
 * Writes evidence/README.md: for every recorded file, the script that writes it, the vault code it ran
 * against, when it was recorded, the commit that ran it where the file says, and the commit that last
 * wrote it.
 * Run with `pnpm evidence:index` after recording anything new.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BLEND_POOLS, FIRST_VAULT_WASM } from "@veltrin/chains/network";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BY_HAND = "by hand, with the Stellar CLI and HTTP checks. No script writes it";
/** The first demo vault, deployed by the gate-zero runs before scripts/deploy.ts recorded deploys. */
const FIRST_VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const WASM_SUFFIX = /-([0-9a-f]{12})\.json$/;
/** A vault deploy record: the code it ran, and the vault it made when there is more than one for that code. */
const VAULT_DEPLOY = /^vault-([0-9a-f]{12})(?:-[A-Z2-7]{8})?\.json$/;
/**
 * Where a run keeps its record once the same flow is rerun on a newer pool, with the pool it ran on:
 * the retired Blend v2 pool's runs, then the retired self-deployed v2.1 pool's.
 */
const KEPT_FOLDERS: readonly (readonly [string, string])[] = [
  ["v2/", "v2 official"],
  ["v2.1-self-deployed/", "v2.1 self-deployed"],
];
const keptIn = (file: string) => KEPT_FOLDERS.find(([folder]) => file.startsWith(folder));
/** Each Blend pool a vault of this repo has used, to its release and whose factory and backstop it sits on. */
const POOL_VERSION = new Map(BLEND_POOLS.map(({ address, version, stack }) => [address, `${version} ${stack}`]));

const SOURCES: [RegExp, string][] = [
  [/^gate-zero\/G0\.(1|9)\.json$/, BY_HAND],
  [/^gate-zero\/G0\.2\.json$/, "scripts/gates/g02-vault-position.ts"],
  [/^gate-zero\/G0\.3\.json$/, "scripts/gates/g03-cctp-out.ts"],
  [/^gate-zero\/G0\.4-(fast|standard)\.json$/, "scripts/gates/g04-cctp-in.ts"],
  [/^gate-zero\/G0\.5\.json$/, "scripts/gates/g05-muxed-contract.ts"],
  [/^gate-zero\/G0\.6\.json$/, "scripts/gates/g06-borrow-and-burn.ts"],
  [/^gate-zero\/G0\.7\.json$/, "scripts/gates/g07-allocate.ts"],
  [/^gate-zero\/G0\.8\.json$/, "scripts/gates/g08-oracle.ts"],
  [/^gate-zero\/funding\.json$/, "scripts/gates/fund.ts"],
  [/^settlement\//, "scripts/gates/settlement.ts"],
  [/^refusals\//, "scripts/gates/refusals.ts"],
  [/^activity\/outside-app-[0-9a-f]{12}\.json$/, "scripts/gates/outside-app.ts"],
  [/^payments\/three-plans(-[0-9a-f]{12})?\.json$/, "scripts/gates/three-plans.ts"],
  [/^payments\/payment-from-credit\.json$/, "scripts/gates/payment.ts"],
  [/^payments\/credit-limit(-utilization)?\.json$/, "scripts/gates/credit-limit.ts"],
  [/^payments\/scheduled-run(-[0-9a-f]{12})?\.json$/, "scripts/gates/scheduled-run.ts"],
  [/^payments\/withdraw-collateral-[0-9a-f]{12}\.json$/, "scripts/gates/withdraw-collateral.ts"],
  [/^payments\/stellar-transfer-[0-9a-f]{12}\.json$/, "scripts/gates/stellar-transfer.ts"],
  [/^passkeys\/passkey-owner-[0-9a-f]{12}\.json$/, "scripts/gates/passkey-owner.ts"],
  [/^passkeys\/passkey-loop-[0-9a-f]{12}\.json$/, "scripts/gates/passkey-loop.ts"],
  [/^passkeys\/passkey-starter-[0-9a-f]{12}\.json$/, "scripts/gates/passkey-starter.ts"],
  [/^policy\/vault-policy-[0-9a-f]{12}\.json$/, "scripts/gates/vault-policy.ts"],
  [/^policy\/vault-policy-repay-[0-9a-f]{12}\.json$/, "scripts/gates/vault-policy-repay.ts"],
  [/^policy\/automatic-repayment-[0-9a-f]{12}\.json$/, "scripts/gates/automatic-repayment.ts"],
  [/^policy\/scheduled-payout-rule-[0-9a-f]{12}\.json$/, "scripts/gates/scheduled-payout-rule.ts"],
  [/^blend\/oracle-aggregator-[0-9a-f]{12}\.json$/, "scripts/gates/blend-oracle.ts"],
  [/^blend\/pool-v2\.1\.json$/, "scripts/blend-v21.ts"],
  [/^blend\/official-pool-v2\.1\.json$/, "scripts/blend-official.ts"],
  [/^blend\/supply-[A-Z2-7]{8}-[0-9T]{13}\.json$/, "scripts/blend-supply.ts"],
  [/^blend\/withdraw-[A-Z2-7]{8}-[0-9T]{13}\.json$/, "scripts/blend-withdraw.ts"],
  [/^payments\/schedule-wallet-consent-[0-9a-f]{12}\.json$/, "by hand, in a browser wallet on the deployed app, read back from the API. No script writes it"],
  [/^chains\/ethereum-sepolia-income-gasless-refused-[0-9a-f]{12}\.json$/, "by hand, from the bundler errors that runs of scripts/gates/new-chain.ts printed. No script writes it"],
  [/^chains\/[a-z-]+-(fallback|late)-mint-[0-9a-f]{12}\.json$/, "scripts/gates/fallback-mint.ts"],
  [/^chains\//, "scripts/gates/new-chain.ts"],
  [/^demo\/fund-vault(-[0-9a-f]{12})?\.json$/, "scripts/demo/fund-vault.ts"],
  [/^demo\/leave-retired-pool-[A-Z2-7]{8}\.json$/, "scripts/demo/leave-retired-pool.ts"],
  [/^demo\/round-trip-[0-9a-f]{12}-[A-Z2-7]{8}\.json$/, "scripts/demo/round-trip.ts"],
  [/^deploy\/vault-policy-[0-9a-f]{12}\.json$/, "scripts/deploy-policy.ts"],
  [/^deploy\//, "scripts/deploy.ts"],
  [/^rent\//, "scripts/extend-ttl.ts"],
];

function files(directory: string, prefix = ""): string[] {
  return readdirSync(directory)
    .sort()
    .flatMap((name) => (statSync(`${directory}/${name}`).isDirectory() ? files(`${directory}/${name}`, `${prefix}${name}/`) : name.endsWith(".json") ? [`${prefix}${name}`] : []));
}

function field(json: unknown, key: string): string | null {
  if (typeof json !== "object" || json === null || !(key in json)) return null;
  const value: unknown = Reflect.get(json, key);
  return typeof value === "string" ? value : null;
}

/** Each vault this repo deployed, by address, to the first 12 characters of the code it runs. */
const VAULT_CODE = new Map<string, string>([
  [FIRST_VAULT, FIRST_VAULT_WASM.slice(0, 12)],
  ...files(`${ROOT}evidence/deploy`).flatMap((name): [string, string][] => {
    const code = VAULT_DEPLOY.exec(name)?.[1];
    const vault = field(Reflect.get(JSON.parse(readFileSync(`${ROOT}evidence/deploy/${name}`, "utf8")), "vault"), "address");
    return code && vault ? [[vault, code]] : [];
  }),
]);

/** Each vault this repo deployed, by address, to the Blend pool its config fixes. */
const VAULT_POOL = new Map<string, string>([
  [FIRST_VAULT, "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW"],
  ...files(`${ROOT}evidence/deploy`).flatMap((name): [string, string][] => {
    const deploy: unknown = JSON.parse(readFileSync(`${ROOT}evidence/deploy/${name}`, "utf8"));
    const vault = field(Reflect.get(deploy as object, "vault"), "address");
    const pool = field(Reflect.get(deploy as object, "config"), "pool");
    return vault && pool ? [[vault, pool]] : [];
  }),
]);

/** When the first vault went on the v2.1 pool. Every vault before it used v2. */
const FIRST_V21_VAULT_AT = field(JSON.parse(readFileSync(`${ROOT}evidence/deploy/vault-c8738cdd856c-CBQNWCZU.json`, "utf8")), "recordedAt")!;

/**
 * The Blend pool a run's vaults used: the pool of the folder a superseded record is kept in, the pool
 * a Blend record's own `pool` field names (a Blend record without one ran no vault), the release and
 * stack of every pool the file names, directly or through a vault this repo deployed, or else the one
 * pool any vault used when the run was recorded.
 */
function blendRelease(file: string, json: unknown, text: string, recorded: string | null): string {
  const kept = keptIn(file);
  if (kept) return kept[1];
  if (file.startsWith("blend/")) {
    const own = field(json, "pool") ?? field(Reflect.get(json as object, "pool"), "address");
    return (own === null ? undefined : POOL_VERSION.get(own)) ?? "none: no vault ran";
  }
  const pools = [...POOL_VERSION.keys()].filter((pool) => text.includes(pool));
  const throughVaults = [...VAULT_POOL].filter(([vault]) => text.includes(vault)).map(([, pool]) => pool);
  const releases = [...new Set([...pools, ...throughVaults].map((pool) => POOL_VERSION.get(pool)))].sort();
  if (releases.length > 0) return releases.join(" and ");
  if (recorded === null) return "v2 official";
  return recorded < FIRST_V21_VAULT_AT ? "v2 official" : "not named in the file";
}

/**
 * The vault code a run used: the file's own `wasm` field, else the code its name carries (gates name
 * their files after the code they ran against), else the code of every known vault the file names.
 */
function vaultCode(file: string, json: unknown, text: string): string {
  const stated = field(json, "wasm") ?? WASM_SUFFIX.exec(file)?.[1];
  if (stated) return `\`${stated.slice(0, 12)}\``;
  const named = [...new Set([...VAULT_CODE].filter(([vault]) => text.includes(vault)).map(([, code]) => `\`${code}\``))];
  return named.length > 0 ? named.join(", ") : "not named in the file";
}

const STELLAR_TX = "https://stellar.expert/explorer/testnet/tx/";
const BASE_TX = "https://sepolia.basescan.org/tx/";

/** The passkey starter run's steps in order, with where each one's transaction sits in the record and where it landed. */
const STARTER_STEPS: readonly (readonly [step: string, path: string, explorer: string])[] = [
  ["The passkey makes its smart account", "smartAccount.deployed", STELLAR_TX],
  ["Veltrin's fee account sends the account its starter XLM", "starter.tx", STELLAR_TX],
  ["The passkey creates the vault", "vault.deploy.hash", STELLAR_TX],
  ["The passkey adds a recovery key", "recovery.added.hash", STELLAR_TX],
  ["The passkey pledges the starter XLM", "deposit.hash", STELLAR_TX],
  ["The passkey pays 1 USDC to Base Sepolia, borrowed and burned in one transaction", "payment.hash", STELLAR_TX],
  ["The payment arrives on Base Sepolia", "payment.mint.hash", BASE_TX],
  ["The passkey sets a rule that sends all income on to the account", "rule.hash", STELLAR_TX],
  ["The passkey opens an invoice's address", "income.opened.hash", STELLAR_TX],
  ["Veltrin's demo payer pays the invoice on Base Sepolia", "income.burn.hash", BASE_TX],
  ["The income arrives on Stellar", "income.mint.hash", STELLAR_TX],
  ["The vault splits the income", "income.allocation.hash", STELLAR_TX],
  ["The passkey adds the income as cash", "cashAdded.hash", STELLAR_TX],
  ["The passkey turns on automatic repayment with a daily cap", "automaticRepayment.on.hash", STELLAR_TX],
  ["Veltrin's scheduler key alone repays the cap", "automaticRepayment.repayment.tx", STELLAR_TX],
  ["The passkey turns automatic repayment off", "automaticRepayment.off.hash", STELLAR_TX],
  ["The recovery key adds a second device's passkey, under a rule of its own", "recoveredDevice.added.hash", STELLAR_TX],
  ["The second device's passkey alone pays 0.1 USDC from cash", "recoveredDevice.payment.hash", STELLAR_TX],
  ["The payment arrives on Base Sepolia", "recoveredDevice.payment.mint", BASE_TX],
  ["The first passkey removes the second device", "recoveredDevice.removed.hash", STELLAR_TX],
];

/** The string at a dotted path in a record. A path that isn't there stops the index, so a renamed field can't drop a step. */
function at(json: unknown, path: string, file: string): string {
  const value = path.split(".").reduce<unknown>((node, key) => (typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined), json);
  if (typeof value !== "string") throw new Error(`evidence/${file} has no ${path}`);
  return value;
}

/** Every transaction of the newest passkey starter run, in the order it made them. */
function starterRun(): string {
  const name = files(`${ROOT}evidence/passkeys`).filter((file) => file.startsWith("passkey-starter-")).at(-1);
  if (!name) return "";
  const file = `passkeys/${name}`;
  const json: unknown = JSON.parse(readFileSync(`${ROOT}evidence/${file}`, "utf8"));
  const pool = at(json, "vault.pool", file);
  const steps = STARTER_STEPS.map(([step, path, explorer]) => {
    const hash = at(json, path, file);
    return `| ${step} | [\`${hash}\`](${explorer}${hash}) |`;
  });
  return `## The passkey starter run

[${file}](${file}) is a passkey account made on ${at(json, "app", file).replace("https://", "")}/start that ran the whole demo on the \`${POOL_VERSION.get(pool) ?? "unlisted"}\` pool, ${pool}, with nothing but the ${at(json, "starter.amount", file)} testnet XLM Veltrin's fee account sent it. Veltrin's fee account paid the fee of every Stellar transaction the account made, and Veltrin's scheduler key alone signed the repayment, for the ${at(json, "automaticRepayment.on.cap", file)} USDC daily cap the passkey set.

| Step | Transaction |
|---|---|
${steps.join("\n")}

`;
}

/** The records no script writes, and whether the time typed into each is later than the commit that wrote it. */
const byHand: { file: string; late: boolean }[] = [];
const names = (list: { file: string }[]): string => list.map(({ file }) => `[${file}](${file})`).join(", ");

const rows = files(`${ROOT}evidence`).map((file) => {
  const text = readFileSync(`${ROOT}evidence/${file}`, "utf8");
  const json: unknown = JSON.parse(text);
  const kept = keptIn(file)?.[0] ?? "";
  const source = SOURCES.find(([pattern]) => pattern.test(file.slice(kept.length)))?.[1];
  if (!source) throw new Error(`no source listed for evidence/${file}`);
  // A rerun takes an earlier run's path, so only the newest commit to touch the path holds what's there now.
  const [written, writtenAt] = execFileSync("git", ["log", "-1", "--format=%h %cI", "--", `evidence/${file}`], { cwd: ROOT, encoding: "utf8" }).trim().split(" ");
  const ran = field(json, "commit");
  const recorded = field(json, "recordedAt") ?? "not stated";
  if (!source.startsWith("scripts/")) byHand.push({ file, late: writtenAt !== undefined && Date.parse(recorded) > Date.parse(writtenAt) });
  return `| [${file}](${file}) | ${source.startsWith("scripts/") ? `[\`${source}\`](../${source})` : source} | ${vaultCode(file, json, text)} | ${blendRelease(file, json, text, field(json, "recordedAt"))} | ${recorded} | ${ran ? `\`${ran.slice(0, 7)}\`` : "not stated"} | ${written ? `\`${written}\`` : "not committed yet"} |`;
});

writeFileSync(
  `${ROOT}evidence/README.md`,
  `# Evidence

Each file here is what a run observed on Stellar testnet and the EVM testnets, written by the script named next to it. Every transaction hash in a file can be checked on a public explorer.

Files recorded from 25 Dec 2026 on name the commit whose code ran (\`commit\`) and whether code outside \`evidence/\` had uncommitted changes at the time (\`uncommittedChanges\`). Older files don't, so for them this table gives only the commit that wrote the file, which came after the run. The code that produced an older file may differ from that commit's. On-chain timestamps are the only proof of when a run happened.

No script writes these ${byHand.length} records. They were put together by hand: ${names(byHand)}.${byHand.some(({ late }) => late) ? ` A time in one of them is what its author wrote down, and ${names(byHand.filter(({ late }) => late))} read later than the commit that wrote each, so go by the commit there.` : ""}

The passkey runs used Chrome's virtual authenticator in a headless browser. No phone or security key has a recorded run.

Three collections on the demo vault of 26 Dec 2026, CDAXBRMA, never received a payment: CBNFIBTECMTDUCLUN2GUAOD2MTJ36O4HWBKAENX4CYQSHMJJX3TZUTFY, CAVPKXXR3RLPXUMK7WRJBB7QPQ74GK2NQISOEX2E7T5CFGIXCUV3QD2A and CAJWHY2Y5RQVIFEZTCEHO2KKPAFAO5BT7PG4X6M2O62AQIRQYERTXZDO. Each was opened for a gasless payment from Ethereum Sepolia that no bundler accepted, so nothing was sent to it. They hold no USDC and no invoice in the app lists them. \`chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json\` has the errors.

Blend pool is the Blend pool the run's vaults used, by release and by whose factory and backstop it sits on: the pool the file names, directly or through a vault, or else the one every vault used when the run was recorded. Every vault until 28 Dec 2026 was on \`v2 official\`, CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW, a third party's pool on Blend's official v2 factory. Later that day new vaults moved to \`v2.1 self-deployed\`, CDTNXULE7FLUTTCHDUN6ZPY5T2F4DUSLHDTCKUP45QYZGRGWWB6H4ALV, Veltrin's own deployment of Blend v2.1's contracts with code matching Blend's own. Both are retired now: their vaults repay and withdraw there and borrow nothing new. Every new vault uses \`v2.1 official\`, CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM, deployed by Blend's official v2.1 factory and backed by Blend's official testnet backstop. When a Blend flow was rerun on a newer pool, its earlier record was kept with the same path under [v2/](v2) for a run on the v2 pool, or [v2.1-self-deployed/](v2.1-self-deployed) for a run on the self-deployed v2.1 pool, and the new run took the old path.

Vault code is the first 12 characters of the vault wasm's hash. A file states it, or carries it in its name, or names a vault this repo deployed: \`c8738cdd856c\` is today's code, run by the demo vault CAIETK7V on v2.1 official, before it by CBQNWCZU on v2.1 self-deployed and before that by CDAXBRMA on v2, \`15cc1aa8b5f4\` the selling vault CBE4MCWS, \`784bc0baf173\` the first demo vault CA3WDTUV and \`d5286a90cc60\` the retired CB37XSPU. "Not named in the file" means the run didn't record which vault it used.

${starterRun()}## Every file

| File | Written by | Vault code | Blend pool | Recorded at | Commit that ran it | Commit that wrote it |
|---|---|---|---|---|---|---|
${rows.join("\n")}

This table is generated by \`pnpm evidence:index\` (\`scripts/evidence-index.ts\`).
`,
);
console.log(`indexed ${rows.length} evidence files`);
