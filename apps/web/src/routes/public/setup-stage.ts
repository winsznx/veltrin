export type Stage = "idle" | "account" | "vault" | "recovery" | "save";
export type StepState = "done" | "current" | "waiting";

const ORDER: Stage[] = ["account", "vault", "recovery", "save"];
/** Where one step stands while the setup is at `stage`. */
export const stateOf = (step: Stage, stage: Stage): StepState => (ORDER.indexOf(step) < ORDER.indexOf(stage) ? "done" : step === stage ? "current" : "waiting");
