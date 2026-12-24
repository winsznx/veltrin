import type { ReactNode } from "react";
import { FooterBand, PublicNav } from "../../shell/public-shell.tsx";
import { Grainient } from "../../ui/bits/grainient.tsx";
import "../../styles/landing.css";
import "../../styles/landing-story.css";
import "../../ui/bits/bits.css";
import { Hero } from "./hero.tsx";
import { IncomeRepays, Settlement, SurvivesFailure, YourRule } from "./screens.tsx";
import { BuiltOn, ChainHub, Closing, InvoicesAndSchedules, LiveFromChain, SellOrBorrow, Statement } from "./story.tsx";

export function Landing(): ReactNode {
  return (
    <div className="landing">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PublicNav floating />
      <main id="main" tabIndex={-1}>
        <Hero />
        <Statement />
        <ChainHub />
        <SellOrBorrow />
        <IncomeRepays />
        <YourRule />
        <InvoicesAndSchedules />
        <Settlement />
        <SurvivesFailure />
        <LiveFromChain />
        <BuiltOn />
      </main>
      <div className="finale">
        <div className="finale-backdrop" aria-hidden="true">
          <Grainient tone="closing" />
        </div>
        <Closing />
        <FooterBand />
      </div>
    </div>
  );
}
