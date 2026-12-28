import { CirclePlus, FilePlus, Info } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useSession } from "../lib/session.tsx";
import { CopyButton } from "../ui/copy.tsx";
import { Qr } from "../ui/qr.tsx";
import { Sheet } from "../ui/sheet.tsx";

/** How to get USDC into the vault: an invoice for a payer on another chain, or funds from the owner's own wallet. */
export function ReceiveSheet({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const { vault } = useSession();
  return (
    <Sheet open={open} onClose={onClose} title="Receive USDC">
      {vault ? (
        <div className="receive-sheet">
          <div className="receive-ways">
            <Link to="/app/invoices/new" className="receive-way" onClick={onClose}>
              <FilePlus className="i" aria-hidden="true" />
              <span>
                <b>Send an invoice</b>
                <small>A client pays from Base, Arbitrum, Ethereum or Polygon, and it lands here.</small>
              </span>
            </Link>
            <Link to="/app/fund" className="receive-way" onClick={onClose}>
              <CirclePlus className="i" aria-hidden="true" />
              <span>
                <b>Add funds yourself</b>
                <small>Move USDC or XLM in from your own Stellar wallet.</small>
              </span>
            </Link>
          </div>
          <div className="receive-address">
            <Qr value={vault} size={132} label={`QR code of the vault address ${vault}`} />
            <div>
              <span className="receive-label">Your vault on Stellar</span>
              <code>{vault}</code>
              <CopyButton value={vault} label="Copy vault address" />
            </div>
          </div>
          <p className="hint">
            <Info className="i" aria-hidden="true" />
            <span>This is a contract address. Only a wallet that can send to contracts can pay it directly, so the two ways above are the ones that count right away.</span>
          </p>
        </div>
      ) : (
        <p className="hint">Connect a wallet or watch the demo vault to see where USDC can come in.</p>
      )}
    </Sheet>
  );
}
