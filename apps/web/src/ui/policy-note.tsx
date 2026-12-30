import type { ReactNode } from "react";
import { Link } from "react-router";

/** Shown wherever an owner turns on a rule Veltrin's vault policy enforces, before they sign for it. */
export function PolicyNote(): ReactNode {
  return (
    <p className="hint">
      The limits are enforced by Veltrin's own vault policy, a new contract that no one outside Veltrin has audited. <Link to="/docs/security#the-vault-policy-is-new-and-not-audited">What that means</Link>
    </p>
  );
}
