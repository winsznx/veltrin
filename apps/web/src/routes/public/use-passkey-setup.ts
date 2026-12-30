import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError, type ForSigners, type StarterStatus } from "../../lib/api.ts";
import type { PasskeyOwner, PreparedCall } from "../../lib/passkey.ts";
import { usePasskeyModule } from "../../lib/passkey-module.ts";
import type { RecoveryKey } from "../../lib/recovery-key.ts";
import { useSession } from "../../lib/session.tsx";
import type { Stage } from "./setup-stage.ts";

const messageOf = (caught: unknown): string => (caught instanceof Error ? caught.message : String(caught));

export interface PasskeySetupState {
  stage: Stage;
  /** The passkey code is here and Veltrin has said whether it can pay for an account. */
  ready: boolean;
  /** Why Veltrin can't pay for a new account now, or null when it can. */
  refusal: string | null;
  /** A signature or its call is under way. */
  busy: boolean;
  /** The next call is being built, before its button turns on. */
  preparing: boolean;
  error: string | null;
  owner: PasskeyOwner | null;
  accountTx: string | null;
  starter: StarterStatus | null;
  starterError: string | null;
  vault: string | null;
  vaultTx: string | null;
  vaultReady: boolean;
  recovery: RecoveryKey | null;
  recoveryReady: boolean;
  begin(): void;
  createVault(): void;
  rebuildVault(): void;
  addRecovery(): void;
  rebuildRecovery(): void;
}

/**
 * Getting started with a passkey, in three signatures: the passkey and its smart account, the vault,
 * then a recovery key shown once. Each step's call is built before its button turns on, so the tap
 * opens the passkey prompt at once, as Safari needs. Veltrin's fee relay sends every call.
 */
export function usePasskeySetup(onStart: () => void): PasskeySetupState {
  const passkeys = usePasskeyModule();
  const { connectPasskey } = useSession();
  const client = useQueryClient();
  const [stage, setStage] = useState<Stage>("idle");
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Asked before the tap, since Safari opens a passkey prompt only straight from one.
  const room = useQuery({ queryKey: ["new-account"], queryFn: () => api.get<{ sponsored: boolean; reason: string | null }>("/relay/new-account"), staleTime: 60_000, retry: false });
  const refusal = room.data?.sponsored === false ? (room.data.reason ?? "Veltrin can't pay for a new account right now. Try again later.") : null;
  const [owner, setOwner] = useState<PasskeyOwner | null>(null);
  const [accountTx, setAccountTx] = useState<string | null>(null);
  const [vault, setVault] = useState<string | null>(null);
  const [vaultTx, setVaultTx] = useState<string | null>(null);
  const [call, setCall] = useState<PreparedCall | null>(null);
  const [keyCall, setKeyCall] = useState<(PreparedCall & { recovery: RecoveryKey }) | null>(null);
  const [sentKey, setSentKey] = useState<RecoveryKey | null>(null);
  const [recovery, setRecovery] = useState<RecoveryKey | null>(null);
  const [starter, setStarter] = useState<StarterStatus | null>(null);
  const [starterError, setStarterError] = useState<string | null>(null);

  const fail = (caught: unknown): void => {
    setBusy(false);
    setError(messageOf(caught));
  };

  const prepareVault = async (who: PasskeyOwner): Promise<void> => {
    if (!passkeys) return;
    setCall(null);
    setPreparing(true);
    try {
      const built = await api.post<ForSigners & { vault: string }>(`/accounts/${who.account}/vault`);
      setVault(built.vault);
      setCall(await passkeys.prepareCall(who, built, [{ kind: "deploy_vault" }]));
    } catch (caught) {
      // A 409 can mean the last try landed after all: the chain then shows the vault.
      const found = caught instanceof ApiError && caught.status === 409 ? await api.get<{ vault: string; deployed: boolean }>(`/accounts/${who.account}/vault`).catch(() => null) : null;
      if (found?.deployed) {
        setVault(found.vault);
        setPreparing(false);
        return toRecovery(who);
      }
      setError(messageOf(caught));
    }
    setPreparing(false);
  };

  const toRecovery = async (who: PasskeyOwner): Promise<void> => {
    setStage("recovery");
    await client.invalidateQueries({ queryKey: ["account-vault"] });
    await prepareRecovery(who);
  };

  /** `sent` is the key of a try that may have landed: if the chain shows it, it's the account's key, and it's shown. */
  const prepareRecovery = async (who: PasskeyOwner, sent: RecoveryKey | null = sentKey): Promise<void> => {
    if (!passkeys) return;
    setKeyCall(null);
    setPreparing(true);
    try {
      setKeyCall(await passkeys.prepareRecoveryKey(who));
    } catch (caught) {
      const landed = caught instanceof ApiError && caught.status === 409 && sent !== null ? await passkeys.holdsRecoveryKey(sent).catch(() => false) : false;
      if (landed && sent) {
        setRecovery(sent);
        setStage("save");
      } else {
        setError(messageOf(caught));
      }
    }
    setPreparing(false);
  };

  /** Asks Veltrin for the account's starter XLM. It needs no signature, so it runs beside the vault step. */
  const askForStarter = (account: string): void => {
    setStarterError(null);
    api.post<StarterStatus>(`/accounts/${account}/starter`).then(
      (answer) => {
        setStarter(answer);
        client.setQueryData(["starter", account], answer);
      },
      (caught: unknown) => setStarterError(messageOf(caught)),
    );
  };

  const begin = (): void => {
    if (!passkeys) return;
    onStart();
    setStage("account");
    setBusy(true);
    setError(null);
    passkeys.createAccount().then(
      (made) => {
        const who = { account: made.account, passkey: made.passkey };
        connectPasskey(who);
        setOwner(who);
        setAccountTx(made.hash);
        setBusy(false);
        setStage("vault");
        askForStarter(who.account);
        void prepareVault(who);
      },
      fail,
    );
  };

  const createVault = (): void => {
    if (!passkeys || !owner || !call) return;
    setBusy(true);
    setError(null);
    passkeys.sendCall(call).then(
      (sent) => {
        setVaultTx(sent.hash);
        setBusy(false);
        void toRecovery(owner);
      },
      (caught: unknown) => {
        fail(caught);
        void prepareVault(owner);
      },
    );
  };

  const addRecovery = (): void => {
    if (!passkeys || !owner || !keyCall) return;
    setBusy(true);
    setError(null);
    setSentKey(keyCall.recovery);
    passkeys.sendCall(keyCall).then(
      () => {
        setRecovery(keyCall.recovery);
        setBusy(false);
        setStage("save");
      },
      (caught: unknown) => {
        fail(caught);
        void prepareRecovery(owner, keyCall.recovery);
      },
    );
  };

  return {
    stage,
    ready: passkeys !== null && !room.isPending,
    refusal,
    busy,
    preparing,
    error,
    owner,
    accountTx,
    starter,
    starterError,
    vault,
    vaultTx,
    vaultReady: call !== null,
    recovery,
    recoveryReady: keyCall !== null,
    begin,
    createVault,
    rebuildVault: () => {
      if (owner) void prepareVault(owner);
    },
    addRecovery,
    rebuildRecovery: () => {
      if (owner) void prepareRecovery(owner);
    },
  };
}
