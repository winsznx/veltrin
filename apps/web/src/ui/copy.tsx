import { Check, Copy, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { ChainTransaction } from "../lib/api.ts";
import { short } from "../lib/format.ts";

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={() => {
        navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          (error: unknown) => console.warn("copy failed", error),
        );
      }}
    >
      {copied ? <Check className="i" aria-hidden="true" /> : <Copy className="i" aria-hidden="true" />}
    </button>
  );
}

/** A transaction hash that opens in the chain's own explorer, so anyone can check it. */
export function TxLink({ tx, chars = 6 }: { tx: ChainTransaction; chars?: number }): ReactNode {
  return (
    <a className="hash link" href={tx.url} target="_blank" rel="noreferrer">
      {short(tx.hash, chars, 4)}
      <ExternalLink className="i" aria-hidden="true" />
      <span className="sr-only">Open on {tx.chain}</span>
    </a>
  );
}

export const stellarExpert = (kind: "contract" | "account" | "tx", id: string): string => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
export const baseScan = (kind: "address" | "tx", id: string): string => `https://sepolia.basescan.org/${kind}/${id}`;

/** An address or transaction on any registry chain, at that chain's own explorer. */
export const evmExplorer = (explorer: string, kind: "address" | "tx", id: string): string => `${explorer}/${kind}/${id}`;
