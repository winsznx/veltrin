import { Fuel, KeyRound, SearchCheck } from "lucide-react";
import type { ReactNode } from "react";
import { InlineError } from "../../ui/states.tsx";
import { AccountStep, RecoveryStep, SaveKey, StartCard, VaultStep } from "./setup-steps.tsx";
import { usePasskeySetup } from "./use-passkey-setup.ts";
import "../../styles/passkey.css";

/** What the owner can rely on while the three signatures run, beside the steps. */
export function SetupFacts(): ReactNode {
  return (
    <aside className="entry-choice setup-facts" aria-labelledby="setup-facts">
      <h2 id="setup-facts">Before you sign</h2>
      <ul>
        <li>
          <KeyRound className="i" aria-hidden="true" />
          <span>Your passkey stays on this device, or in the passkey manager it syncs with. Veltrin only gets its public key and signatures.</span>
        </li>
        <li>
          <Fuel className="i" aria-hidden="true" />
          <span>Veltrin's fee relay pays each network fee. It only sends calls that create or act on a Veltrin account or vault, and it can't sign for you.</span>
        </li>
        <li>
          <SearchCheck className="i" aria-hidden="true" />
          <span>Each step links to its transaction on stellar.expert, so you can check what you signed.</span>
        </li>
      </ul>
    </aside>
  );
}

/** Getting started with a passkey: a card to begin, then the three signatures and the recovery key. */
export function PasskeySetup({ onStart }: { onStart: () => void }): ReactNode {
  const setup = usePasskeySetup(onStart);
  const { stage, error, recovery } = setup;

  if (stage === "idle") return <StartCard ready={setup.ready} refusal={setup.refusal} onBegin={setup.begin} />;

  return (
    <section className="card card-pad setup" aria-labelledby="setup-title">
      <div className="setup-head">
        <h2 id="setup-title">Start with a passkey</h2>
        <p>Three signatures, one tap each. Veltrin's fee relay sends each one and pays its network fee.</p>
      </div>
      <ol className="setup-steps">
        <AccountStep {...setup} />
        <VaultStep {...setup} />
        <RecoveryStep {...setup} />
      </ol>
      <div className="setup-live" aria-live="polite">
        {error && <InlineError>{error}</InlineError>}
      </div>
      {stage === "save" && recovery && <SaveKey recovery={recovery} />}
    </section>
  );
}
