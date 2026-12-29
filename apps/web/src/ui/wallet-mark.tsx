import { KeyRound } from "lucide-react";
import type { ReactNode } from "react";
import { PASSKEY_WALLET, type Viewer } from "../lib/session.tsx";

type OwnerWallet = Extract<Viewer, { kind: "owner" }>["wallet"];

/** The signer's mark beside an address: the wallet app's own icon, or a key for a passkey account. */
export function WalletMark({ wallet, size }: { wallet: OwnerWallet; size: number }): ReactNode {
  if (wallet.id === PASSKEY_WALLET.id)
    return (
      <span className="wallet-mark" style={{ width: size, height: size }} aria-hidden="true">
        <KeyRound className="i" />
      </span>
    );
  return <img src={wallet.icon} alt="" width={size} height={size} />;
}
