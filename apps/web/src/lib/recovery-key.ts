/**
 * The recovery key an owner saves when they make a passkey account, and how /recover reads it back.
 * The saved text names the account too, so a lost phone leaves the owner one thing to keep.
 */
import { StrKey } from "@stellar/stellar-sdk";

export interface RecoveryKey {
  account: string;
  secret: string;
}

/** The text an owner saves: the account and its recovery key, with what the key can do. */
export function recoveryText({ account, secret }: RecoveryKey): string {
  return [
    "Veltrin recovery key",
    `Account: ${account}`,
    `Recovery key: ${secret}`,
    "",
    "Anyone with this key controls the account and what its vault holds. Keep it offline and private.",
    "To use it, open https://veltrin.xyz/recover on the new device.",
    "",
  ].join("\n");
}

/** One of the two values in the saved text, named as the owner sees it. */
interface Part {
  letter: string;
  noun: string;
  aNoun: string;
  aLetter: string;
  label: RegExp;
  isValid: (value: string) => boolean;
}

const ACCOUNT: Part = {
  letter: "C",
  noun: "account address",
  aNoun: "an account address",
  aLetter: "a C",
  label: /^\s*account\s*:(.*)$/i,
  isValid: (value) => StrKey.isValidContract(value),
};

const SECRET: Part = {
  letter: "S",
  noun: "recovery key",
  aNoun: "a recovery key",
  aLetter: "an S",
  label: /^\s*recovery key\s*:(.*)$/i,
  isValid: (value) => StrKey.isValidEd25519SecretSeed(value),
};

const LENGTH = 56;
const SEPARATORS = /[\s:,;"'()[\]<>«»“”‘’]+/;
const KEY_PIECE = /^[A-Z2-7]+$/i;
const PASTED_PIECE = /^[A-Z0-9.…]+$/;
const LOOKALIKES: Record<string, string> = { "0": "O", "1": "I", "8": "B" };
const MANY = "That text has more than one account or key. Paste just the one you saved.";

type Reading = { value: string } | { problem: string };

/** The account and key in text an owner pastes, or a plain reason they can't be read from it. */
export function readRecoveryText(text: string): RecoveryKey | string {
  const account = readPart(text, ACCOUNT);
  if ("problem" in account) return account.problem;
  const secret = readPart(text, SECRET);
  if ("problem" in secret) return secret.problem;
  return { account: account.value, secret: secret.value };
}

/** The part's value, found in any case and across a line break, or what's wrong with the closest try at it. */
function readPart(text: string, part: Part): Reading {
  const pieces = piecesOf(text);
  const whole = new Set(
    pieces
      .map((piece, start) => (piece[0]?.toUpperCase() === part.letter ? joinWrapped(pieces, start, KEY_PIECE).toUpperCase() : ""))
      .filter((value) => value.length === LENGTH && part.isValid(value)),
  );
  if (whole.size > 1) return { problem: MANY };
  const [value] = whole;
  if (value) return { value };
  const attempt = labelled(text, part) ?? longestAttempt(pieces, part);
  if (attempt) return { problem: diagnose(attempt, part) };
  return { problem: `Paste the whole saved text. It has your ${part.noun}, which starts with ${part.letter} and is ${LENGTH} characters long.` };
}

function piecesOf(text: string): string[] {
  return text
    .split(SEPARATORS)
    .map((piece) => (piece.endsWith(".") && !piece.endsWith("..") ? piece.slice(0, -1) : piece))
    .filter((piece) => piece !== "");
}

/** The piece at start, with the pieces after it while they could be the rest of a value that wrapped. */
function joinWrapped(pieces: string[], start: number, rest: RegExp): string {
  let joined = pieces[start] ?? "";
  for (let next = start + 1; joined.length < LENGTH && next < pieces.length && rest.test(pieces[next] ?? ""); next += 1) joined += pieces[next];
  return joined;
}

/** What follows the part's label in the saved text, with any lines it wrapped onto. */
function labelled(text: string, part: Part): string | null {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => part.label.test(line));
  if (at === -1) return null;
  const rest = [part.label.exec(lines[at] ?? "")?.[1] ?? ""];
  for (const line of lines.slice(at + 1)) {
    if (!PASTED_PIECE.test(line.trim())) break;
    rest.push(line);
  }
  const pieces = piecesOf(rest.join(" "));
  return pieces.length === 0 ? null : joinWrapped(pieces, 0, PASTED_PIECE);
}

/** The longest run of capitals and digits that starts with the part's letter, for text with no label. */
function longestAttempt(pieces: string[], part: Part): string | null {
  return pieces
    .map((piece, start) => (piece.startsWith(part.letter) && PASTED_PIECE.test(piece) ? joinWrapped(pieces, start, PASTED_PIECE) : ""))
    .filter((attempt) => attempt.length >= 8)
    .reduce<string | null>((longest, attempt) => (longest === null || attempt.length > longest.length ? attempt : longest), null);
}

function diagnose(value: string, part: Part): string {
  const pasted = `The ${part.noun} you pasted`;
  const whole = `A whole one is ${LENGTH} characters: ${part.aLetter}, then ${LENGTH - 1} capital letters and digits from 2 to 7.`;
  const shortened = ["…", "..."].find((mark) => value.includes(mark));
  if (shortened) return `${pasted} has "${shortened}" in it, so it was shortened when it was copied. ${whole} Copy it again from the saved text.`;
  const upper = value.toUpperCase();
  if (upper[0] !== part.letter) return `${pasted} starts with ${value[0]}, and ${part.aNoun} starts with ${part.letter}. ${whole}`;
  const strangers = [...new Set(upper.replace(/[A-Z2-7]/g, ""))];
  if (strangers.length > 0) {
    const typed = strangers.filter((character) => character in LOOKALIKES).map((character) => `${character} in place of ${LOOKALIKES[character]}`);
    const hint = typed.length > 0 ? ` If it was typed in, look for ${sentenceList(typed)}.` : "";
    return `${pasted} has ${quoted(strangers)} in it, which ${part.aNoun} never has. ${whole}${hint}`;
  }
  if (upper.length < LENGTH) return `${pasted} is ${upper.length} characters long, so part of it was cut off. ${whole}`;
  if (upper.length > LENGTH) return `${pasted} is ${upper.length} characters long, so something else was pasted with it. ${whole}`;
  return `${pasted} is the right length, but at least one character in it is wrong. Copy it again from the saved text, or check it one character at a time.`;
}

function quoted(characters: string[]): string {
  const shown = characters.slice(0, 3).map((character) => `"${character}"`);
  return characters.length > 3 ? `${shown.join(", ")} and other characters` : sentenceList(shown);
}

function sentenceList(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
