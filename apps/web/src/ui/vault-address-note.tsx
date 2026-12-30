import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/**
 * What the vault's own address is for. The vault counts USDC it holds as cash, and no function of its
 * contract moves any other token it holds, so XLM sent straight to it can't be got back.
 */
export function VaultAddressNote({ className }: { className?: string }): ReactNode {
  return (
    <p className={className ? `hint ${className}` : "hint"}>
      <TriangleAlert className="i" aria-hidden="true" />
      <span>This is the vault's contract, for looking it up. Don't send XLM to it: nothing in the contract can pledge or return XLM sent here, so it would be stuck for good. USDC sent here on Stellar counts as cash.</span>
    </p>
  );
}
