import type { ReactNode } from "react";
import { PublicNav } from "../../shell/public-shell.tsx";
import "../../styles/activity.css";
import "../../styles/invoices.css";
import "../../styles/landing.css";
import { BuiltOn } from "./built-on.tsx";
import { CheckOurWork, Closing, LandingFooter } from "./closing.tsx";
import { Hero } from "./hero.tsx";
import { Parties } from "./parties.tsx";
import { Measured, Receipts } from "./proof.tsx";
import { Fund, GetPaid, Repay, Schedules, SurvivesFailure } from "./steps.tsx";
import { WhatItDoes } from "./what-it-does.tsx";

/** The story in the order a visitor asks it: what is this, on what, what can I do, who else, then each step and its proof. */
export function Landing(): ReactNode {
  return (
    <div className="landing">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PublicNav />
      <main id="main" tabIndex={-1}>
        <Hero />
        <BuiltOn />
        <WhatItDoes />
        <Parties />
        <Fund />
        <GetPaid />
        <Repay />
        <Schedules />
        <SurvivesFailure />
        <Measured />
        <Receipts />
        <Closing />
        <CheckOurWork />
      </main>
      <LandingFooter />
    </div>
  );
}
