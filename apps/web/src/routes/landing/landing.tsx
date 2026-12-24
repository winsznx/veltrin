import type { ReactNode } from "react";
import { PublicNav } from "../../shell/public-shell.tsx";
import "../../styles/landing.css";
import { Hero } from "./hero.tsx";
import { BuiltOnStellar, Closing, IncomeRepays, PayFromCredit, Settlement, SurvivesFailure, YourRule } from "./screens.tsx";

export function Landing(): ReactNode {
  return (
    <div className="landing">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PublicNav floating />
      <main id="main" tabIndex={-1}>
        <Hero />
        <PayFromCredit />
        <IncomeRepays />
        <YourRule />
        <Settlement />
        <SurvivesFailure />
        <BuiltOnStellar />
      </main>
      <Closing />
    </div>
  );
}
