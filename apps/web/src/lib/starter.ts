import type { StarterStatus } from "./api.ts";

/** What the fund page tells a passkey owner about their account's first XLM. */
export interface StarterCopy {
  tone: "sent" | "sending" | "empty";
  title: string;
  body: string;
  /** Whether the owner can ask Veltrin for the XLM from the page. */
  canAsk: boolean;
}

const MANUAL = "send testnet XLM or USDC to its address from any wallet that can pay a contract address";
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const EMPTY = "Your passkey account starts empty";

/** The fund page's words for a starter reading, or for none yet. The account's address shows under every one of them. */
export function starterCopy(status: StarterStatus | undefined): StarterCopy {
  if (status?.sent?.landed)
    return { tone: "sent", title: `Veltrin sent your account ${status.amount} testnet XLM to start`, body: `Add it below as collateral, then pay from credit. To add more, ${MANUAL}.`, canAsk: false };
  if (status?.sent)
    return { tone: "sending", title: `Veltrin is sending your account ${status.amount} testnet XLM`, body: "It usually lands within a few seconds. This card updates when it does.", canAsk: false };
  const empty = (body: string, canAsk = false): StarterCopy => ({ tone: "empty", title: EMPTY, body, canAsk });
  switch (status?.blocked) {
    case null:
      return empty(`Veltrin sends ${status.amount} testnet XLM once to each account made on /start, enough to add as collateral and pay from credit. Or ${MANUAL}.`, true);
    case "day":
      return empty(`Veltrin has sent all the testnet XLM it gives out today, so it can't send yours now. ${capital(MANUAL)}, or come back tomorrow.`);
    case "floor":
    case "off":
    case "network":
      return empty(`Veltrin isn't sending testnet XLM right now. ${capital(MANUAL)}.`);
    default:
      return empty(`The buttons below move XLM or USDC from your account into the vault, so the account needs some first. ${capital(MANUAL)}.`);
  }
}
