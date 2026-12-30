const GROUP = /\B(?=(\d{3})+(?!\d))/g;

function split(value: string): { negative: boolean; whole: string; fraction: string } {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) throw new Error(`not a decimal: ${value}`);
  const negative = trimmed.startsWith("-");
  const [whole = "0", fraction = ""] = trimmed.replace(/^-/, "").split(".");
  return { negative, whole: whole.replace(/^0+(?=\d)/, ""), fraction };
}

/**
 * A decimal string cut to `places` with thousands grouped. It truncates toward zero, so credit or
 * cash is never shown as more than it is.
 */
export function money(value: string, places = 2): string {
  const { negative, whole, fraction } = split(value);
  const cut = fraction.padEnd(places, "0").slice(0, places);
  return show(negative, whole, cut, places);
}

/** Rounds away from zero, for debts and fees, so what is owed is never shown as less than it is. */
export function owed(value: string, places = 2): string {
  const { negative, whole, fraction } = split(value);
  const scale = 10n ** BigInt(places);
  let units = BigInt(whole) * scale + BigInt(fraction.padEnd(places, "0").slice(0, places) || "0");
  if (/[1-9]/.test(fraction.slice(places))) units += 1n;
  const text = units.toString().padStart(places + 1, "0");
  return show(negative, text.slice(0, text.length - places), text.slice(text.length - places), places);
}

function show(negative: boolean, whole: string, cut: string, places: number): string {
  const shown = `${whole.replace(GROUP, ",")}${places > 0 ? `.${cut}` : ""}`;
  const isZero = /^[0,.]*$/.test(shown);
  return negative && !isZero ? `−${shown}` : shown;
}

/** Like money, but drops a fraction that is all zeros: 2,000 rather than 2,000.00. */
export function amount(value: string, places = 2): string {
  const shown = money(value, places);
  return shown.replace(/\.0+$/, "");
}

/** Integer units with `decimals` places, as a decimal string: "49993500" at 7 is "4.99935". */
export function fromUnits(units: string, decimals: number): string {
  const negative = units.startsWith("-");
  const digits = units.replace(/^-/, "").padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** A decimal string as integer units with `decimals` places, cut toward zero past them: "4.99935" at 7 is 49993500n. */
export function toUnits(value: string, decimals: number): bigint {
  const { negative, whole, fraction } = split(value);
  const units = BigInt(`${whole}${fraction.padEnd(decimals, "0").slice(0, decimals)}`);
  return negative ? -units : units;
}

/** Compares two decimal strings exactly. */
export function compare(left: string, right: string): number {
  const a = split(left);
  const b = split(right);
  const width = Math.max(a.fraction.length, b.fraction.length);
  const big = ({ negative, whole, fraction }: ReturnType<typeof split>) => (negative ? -1n : 1n) * BigInt(`${whole}${fraction.padEnd(width, "0")}`);
  const difference = big(a) - big(b);
  return difference === 0n ? 0 : difference > 0n ? 1 : -1;
}

export const isPositive = (value: string): boolean => compare(value, "0") > 0;

/** A sale's cost against the oracle price. A negative cost means the sale beat the oracle, which is said as such. */
export function saleTerms(saleCost: string | null, costs: string): string {
  if (saleCost === null) return "with no oracle price to compare it with right now";
  if (compare(saleCost, "0") < 0) return `${money(saleCost.replace(/^-/, ""))} better than the oracle price`;
  return `costs ${money(saleCost)} in ${costs}`;
}

export function short(address: string, head = 4, tail = 4): string {
  const lead = address.startsWith("0x") ? head + 2 : head;
  return address.length <= lead + tail + 1 ? address : `${address.slice(0, lead)}…${address.slice(-tail)}`;
}

export const percent = (bps: number): string => `${Number.isInteger(bps / 100) ? bps / 100 : (bps / 100).toFixed(2).replace(/0$/, "")}%`;

/** Yearly rate as a fraction, "0.0009000", shown as a percentage with two places. */
export function yearly(rate: string): string {
  return `${money((Number(rate) * 100).toFixed(4), 2)}%`;
}

export function clock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}

/** A time to the second, for the steps of one transfer. */
export function clockSeconds(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso));
}

/** A calendar day. Due dates are days, not instants, so they're read in UTC, where they were written. */
export function day(iso: string, timeZone = "UTC"): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(iso));
}

export function ago(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h ago`;
  return day(iso);
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Time between the first and last timeline entries that match. */
export function between(timeline: { state: string; at: string }[], from: string, to: string): number | null {
  const start = timeline.find(({ state }) => state === from);
  const end = timeline.findLast(({ state }) => state === to);
  return start && end ? Date.parse(end.at) - Date.parse(start.at) : null;
}
