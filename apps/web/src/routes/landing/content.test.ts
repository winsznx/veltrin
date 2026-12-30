import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { payoutChains } from "../../../../../packages/chains/src/registry.ts";
import { CADENCES } from "../../../../../packages/domain/src/schedule.ts";
import { allCopy, builtOn, checkOurWork, closing, footer, fund, hero, measured, parties, receipts, repay, schedules, SPLIT_TITLE, survives, whatItDoes } from "./content.ts";

const EVIDENCE = new URL("../../../../../evidence/", import.meta.url);
const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, "utf8"));
const evidenceFile = (path: string): unknown => readJson(new URL(path, EVIDENCE));

function field(value: unknown, ...path: (string | number)[]): unknown {
  let at = value;
  for (const key of path) {
    if (typeof at !== "object" || at === null) throw new Error(`no ${path.join(".")} in a recorded file`);
    at = Reflect.get(at, key);
  }
  return at;
}

const text = (value: unknown, ...path: (string | number)[]): string => {
  const found = field(value, ...path);
  if (typeof found !== "string") throw new Error(`${path.join(".")} is not a string`);
  return found;
};

const count = (value: unknown, ...path: (string | number)[]): number => {
  const found = field(value, ...path);
  if (typeof found !== "number") throw new Error(`${path.join(".")} is not a number`);
  return found;
};

const list = (value: unknown, ...path: (string | number)[]): unknown[] => {
  const found = field(value, ...path);
  if (!Array.isArray(found)) throw new Error(`${path.join(".")} is not a list`);
  return found;
};

/** Every number in every recorded file and the saved API readings. Whole-number strings are USDC (6 places) or Stellar (7 places) units. */
function recordedNumbers(): number[] {
  const files: URL[] = [new URL("../../lib/readings.json", import.meta.url)];
  for (const folder of readdirSync(EVIDENCE, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    for (const name of readdirSync(new URL(`${folder.name}/`, EVIDENCE))) {
      if (name.endsWith(".json")) files.push(new URL(`${folder.name}/${name}`, EVIDENCE));
    }
  }
  const out: number[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "number") out.push(value, value / 1000);
    else if (typeof value === "string" && /^-?\d+\.\d+$/.test(value)) out.push(Number(value));
    else if (typeof value === "string" && /^-?\d+$/.test(value)) out.push(Number(value) / 1e6, Number(value) / 1e7);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object" && value !== null) Object.values(value).forEach(walk);
  };
  files.forEach((file) => walk(readJson(file)));
  return out;
}

/** Shown figures: a decimal point, not inside a hash or an ID. Dates are checked on their own. */
const FIGURE = /(?<![\w.])\d[\d,]*\.\d+(?![\w])/g;
const DATE = /\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}\b/g;

const shownAs = (value: number, places: number): string[] => {
  const scale = 10 ** places;
  return [Math.floor(value * scale), Math.round(value * scale), Math.ceil(value * scale)].map((units) => (units / scale).toFixed(places));
};

const spanSeconds = (timeline: unknown[]): number => {
  const first = timeline[0];
  const last = timeline.at(-1);
  return (Date.parse(text(last, "at")) - Date.parse(text(first, "at"))) / 1000;
};

test("every figure the landing shows is a recorded value, rounded the way the page rounds it", () => {
  // #given every number in the evidence files and the saved API readings
  const recorded = recordedNumbers();
  const readings = readJson(new URL("../../lib/readings.json", import.meta.url));
  const quote = evidenceFile("payments/three-plans.json");
  const schedule = evidenceFile("payments/scheduled-run.json");
  // #and the three times worked out from recorded timelines rather than stored
  const derived = [
    spanSeconds(list(readings, "receipts", 0, "timeline")),
    count(list(quote, "timeline").at(-1), "atMs") / 1000,
    count(list(schedule, "timeline").at(-1), "atMs") / 1000,
  ];

  // #when each figure in the copy is looked up
  const unexplained = allCopy()
    .flatMap((line) => (line.replace(DATE, "").match(FIGURE) ?? []).map((figure) => ({ figure, line })))
    .filter(({ figure }) => {
      const plain = figure.replaceAll(",", "");
      const places = plain.split(".")[1]?.length ?? 0;
      return ![...recorded, ...derived].some((value) => shownAs(Math.abs(value), places).includes(plain));
    });

  // #then none was typed in by hand
  assert.deepEqual(unexplained, []);
});

test("every date the landing names is the day a run was recorded", () => {
  // #given the day of every timestamp in the evidence files
  const days = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
      days.add(new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object" && value !== null) Object.values(value).forEach(walk);
  };
  for (const folder of ["demo", "payments", "chains", "settlement", "gate-zero"]) {
    for (const name of readdirSync(new URL(`${folder}/`, EVIDENCE))) walk(evidenceFile(`${folder}/${name}`));
  }
  walk(readJson(new URL("../../lib/readings.json", import.meta.url)));

  // #when the copy's dates are collected, leaving the project's own start date aside
  const named = allCopy()
    .filter((line) => !line.startsWith("All code in this repository"))
    .flatMap((line) => line.match(DATE) ?? []);

  // #then each one is a recorded day
  assert.ok(named.length > 0);
  for (const day of named) assert.ok(days.has(day), `${day} is not a recorded day`);
});

test("the hero's loop is the demo vault's recorded debt, up on the payout and down on the income", () => {
  // #given the demo vault's three readings
  const vault = evidenceFile("demo/round-trip-c8738cdd856c-CAIETK7V.json");
  const debt = (when: string): number => Number(text(vault, when, "debt"));

  // #when the hero's figures are read
  const { debtBefore, debtAfterPayment, debtAfterIncome } = hero.loop;

  // #then each one is the recorded debt rounded up to the cent, and the debt falls
  assert.equal(debtBefore, (Math.ceil(debt("before") * 100) / 100).toFixed(2));
  assert.equal(debtAfterPayment, (Math.ceil(debt("afterCredit") * 100) / 100).toFixed(2));
  assert.equal(debtAfterIncome, (Math.ceil(debt("afterIncome") * 100) / 100).toFixed(2));
  assert.ok(Number(debtAfterIncome) < Number(debtAfterPayment));
  assert.equal(repay.debtFrom, debtAfterPayment);
  assert.equal(repay.debtTo, debtAfterIncome);
});

test("the measured figures are worked out from the recorded runs", () => {
  // #given the gate-zero payouts, the Arbitrum, Ethereum and Amoy payouts and the crash runs
  const timed = (path: string): number => {
    const payout = field(evidenceFile(path), "payout");
    return (count(payout, "burnToAttestationMs") + count(payout, "attestationToMintMs")) / 1000;
  };
  const payouts = [
    ...list(evidenceFile("gate-zero/G0.3.json"), "runs").map((run) => count(run, "burnToMintMs") / 1000),
    timed("chains/arbitrum-sepolia-payout.json"),
    timed("chains/ethereum-sepolia-payout-c8738cdd856c.json"),
    timed("chains/polygon-amoy-payout-c8738cdd856c.json"),
  ];
  const crashFiles = ["out-crash-after-burn", "out-own-relay-crash", "out-two-workers", "out-never-sent", "in-crash-twice", "in-settled-by-others"];
  const landedRuns = crashFiles.filter((name) => field(evidenceFile(`settlement/${name}.json`), "delivered") !== null);
  const income = count(list(evidenceFile("settlement/in-fast.json"), "timeline").at(-1), "atMs") / 1000;

  // #when the stats are read
  const [speed, split, twice] = measured.stats;

  // #then the burn-to-mint range covers every payout, the split time is the fast income, and no run paid twice
  assert.equal(speed?.value, `${Math.round(Math.min(...payouts))} to ${Math.round(Math.max(...payouts))} s`);
  assert.equal(speed?.body.startsWith(`${payouts.length} payouts`), true);
  assert.equal(split?.value, `${income.toFixed(1)} s`);
  assert.equal(twice?.value, `0 of ${landedRuns.length}`);
  assert.equal(survives.rows.length, crashFiles.length);
});

test("a crash run whose burn never landed links to no transaction", () => {
  // #given the crash runs, one of which signed a burn that never reached the ledger
  // #when the ones that delivered nothing are read
  const burns = survives.rows.filter(({ arrived }) => arrived === "Nothing").map(({ burn }) => burn);
  // #then there's no burn to open
  assert.deepEqual(burns, [null]);
});

test("the receipts show a recorded payment for every chain Veltrin pays", () => {
  // #given the chains the registry offers payouts to
  const paid = payoutChains().map(({ key }) => key).sort();

  // #when the receipt tabs' chains are read
  const shown = receipts.tabs.map(({ receipt }) => receipt.chain?.key ?? "").sort();

  // #then there is one tab per chain, and each tab's receipt delivered something
  assert.deepEqual(shown, paid);
  assert.equal(receipts.tabs.every(({ receipt }) => Number(receipt.delivered ?? 0) > 0), true);
});

test("the schedule copy offers exactly the cadences the product allows", () => {
  // #given the cadences a schedule can run on
  const offered = schedules.body.match(/every ([\d, or]+) days/)?.[1] ?? "";

  // #when the copy's list is read
  const days = offered.split(/, | or /).map(Number);

  // #then they match
  assert.deepEqual(days, [...CADENCES]);
});

test("the landing names the split with the product's own title", () => {
  // #given the split card the product renders
  const card = readFileSync(new URL("../../ui/invoice-parts.tsx", import.meta.url), "utf8");

  // #then the landing's name for it is the same words
  assert.ok(card.includes(`<h2>${SPLIT_TITLE}</h2>`));
  assert.equal(whatItDoes.cards.repay.title, "Repay from income");
});

const BANNED = ["orbit", "any chain", "seamless", "unlock", "empower", "revolutionary", "leverage", "robust"];
const GATED = [
  "zipper",
  "webhook",
  "batch payment",
  "registry",
  "x402",
  "mpp",
  "sdk",
  "cli",
  "pwa",
  "extension",
  "usdt0",
  "axelar",
  "layerzero",
  "mainnet",
  "solana",
  "hardware wallet",
  "walletconnect",
];

test("the hero leads with the passkey start, then the demo, a wallet and a way back in", () => {
  // #given the hero's ways in
  const { primary, secondary, wallet, signIn } = hero;

  // #when their destinations are read in order
  const destinations = [primary.to, secondary.to, wallet.to, signIn.to];

  // #then the passkey start comes first and an existing passkey signs in on /recover
  assert.deepEqual(destinations, ["/start", "/demo", "/connect", "/recover"]);
});

test("the closing section offers the same ways in as the hero, in the same order", () => {
  // #given the closing section's ways in
  const { primary, secondary, wallet, signIn } = closing;

  // #when their destinations are read in order
  const destinations = [primary.to, secondary.to, wallet.to, signIn.to];

  // #then they match the hero's
  assert.deepEqual(destinations, [hero.primary.to, hero.secondary.to, hero.wallet.to, hero.signIn.to]);
});

test("no copy carries an em dash, a banned word or a feature this build holds back", () => {
  // #given every sentence and label on the landing
  const copy = allCopy();

  // #when each is checked
  const words = (line: string): string => ` ${line.toLowerCase().replace(/[^a-z0-9 ]+/g, " ")} `;
  const dashed = copy.filter((line) => /[\u2014\u2013]/.test(line));
  const banned = copy.filter((line) => BANNED.some((word) => words(line).includes(` ${word}`)));
  const gated = copy.filter((line) => GATED.some((word) => words(line).includes(` ${word} `) || words(line).includes(` ${word}s `)));
  const contrast = copy.filter((line) => /\bnot\b[^.]*,\s*but\b|\bit'?s not\b[^.]*,\s*it'?s\b/i.test(line));

  // #then none turns up
  assert.ok(copy.length > 150);
  assert.deepEqual(dashed, []);
  assert.deepEqual(banned, []);
  assert.deepEqual(gated, []);
  assert.deepEqual(contrast, []);
});

test("headlines are sentence case without semicolons", () => {
  // #given every section title on the landing
  const titles = [hero.headline.first, hero.headline.second, builtOn.title, whatItDoes.title, parties.title, fund.title, schedules.title, repay.title, survives.title, measured.title, receipts.title, closing.title, checkOurWork.title];

  // #then each starts with a capital, keeps the rest lower case apart from names, and has no semicolon
  const NAMES = new Set(["Veltrin", "Stellar", "USDC", "Base", "Arbitrum", "Ethereum", "API"]);
  for (const title of titles) {
    assert.ok(!title.includes(";"), title);
    assert.match(title, /^[A-Z0-9]/);
    const capitalised = title.split(/(?<=\.) /).flatMap((sentence) => sentence.split(" ").slice(1)).filter((word) => /^[A-Z]/.test(word) && !NAMES.has(word.replace(/[^\w]/g, "")));
    assert.deepEqual(capitalised, [], title);
  }
});

test("nothing on the landing links to the source repository while it is private", () => {
  // #given every link the landing's copy carries
  const links = JSON.stringify([whatItDoes, parties, fund, repay, schedules, survives, receipts, closing, checkOurWork, footer]);

  // #then none goes to a code host
  assert.ok(!/github\.com|gitlab\.com/.test(links));
});
