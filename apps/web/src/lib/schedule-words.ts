import type { RunStatus, Schedule } from "./api.ts";

export type SignedBy = Schedule["signedBy"];

const RUN_LABELS: Record<RunStatus, string> = {
  ready: "Ready to sign",
  paying: "On its way",
  paid: "Paid",
  needs_attention: "Needs a look",
  skipped: "Skipped",
  limit_reached: "Over the limit",
};

/** A run's status in words. An open run the scheduler key pays waits for the worker, not for a signature. */
export const runLabel = (status: RunStatus, signedBy: SignedBy): string => (status === "ready" && signedBy === "veltrin_scheduler" ? "Due now" : RUN_LABELS[status]);

/** Who signs a schedule's runs, as its card names them. */
export const RUN_SIGNER: Record<SignedBy, string> = {
  owner: "The vault's owner, run by run",
  veltrin_scheduler: "Veltrin's scheduler key, under the rule the owner added",
};

/** What happens to a schedule's open run, for Home's "Up next". */
export const openRunLine = (signedBy: SignedBy): string => (signedBy === "veltrin_scheduler" ? "Veltrin's scheduler key pays it from the vault's cash." : "It waits for your signature.");
