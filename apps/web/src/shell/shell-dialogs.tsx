import { Search } from "lucide-react";
import { createContext, use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useSession } from "../lib/session.tsx";
import { setTheme, useTheme } from "../lib/theme.ts";
import { WalletPicker } from "../ui/wallet-picker.tsx";
import { CommandPalette } from "./command-palette.tsx";
import { paletteItems, type PaletteItem } from "./palette-items.ts";
import { ReceiveSheet } from "./receive-sheet.tsx";

export type ShellDialog = "palette" | "receive" | "connect";

interface ShellDialogs {
  show(dialog: ShellDialog): void;
}

const ShellDialogsContext = createContext<ShellDialogs | null>(null);
const NOTICE_MS = 2400;

export function useShellDialogs(): ShellDialogs {
  const dialogs = use(ShellDialogsContext);
  if (!dialogs) throw new Error("useShellDialogs outside ShellDialogsProvider");
  return dialogs;
}

const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));

/** A page's own dialog is open, so the shortcuts leave it alone. */
const pageDialogOpen = (): boolean => document.querySelector("dialog[open]:not(.palette-dialog)") !== null;

/** The shell's dialogs, opened from anywhere in it: search, Receive and the wallet picker, with ⌘K, Ctrl K and "/" for search. */
export function ShellDialogsProvider({ children }: { children: ReactNode }): ReactNode {
  const [open, setOpen] = useState<ShellDialog | null>(null);
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number | undefined>(undefined);
  const navigate = useNavigate();
  const theme = useTheme();
  const { viewer, vault, watchDemo, disconnect } = useSession();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !typing(event.target);
      if ((!command && !slash) || pageDialogOpen()) return;
      event.preventDefault();
      setOpen((current) => (command && current === "palette" ? null : (current ?? "palette")));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const dialogs = useMemo<ShellDialogs>(() => ({ show: (dialog) => setOpen(dialog) }), []);
  const closing = (dialog: ShellDialog) => (): void => setOpen((current) => (current === dialog ? null : current));

  const say = (text: string): void => {
    window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(""), NOTICE_MS);
  };

  const run = (item: PaletteItem): void => {
    setOpen(null);
    if (item.kind === "page") {
      void navigate(item.to);
      return;
    }
    switch (item.action) {
      case "receive":
      case "connect":
        setOpen(item.action);
        return;
      case "theme":
        setTheme(theme === "dark" ? "light" : "dark");
        return;
      case "watch-demo":
        watchDemo();
        void navigate("/app");
        return;
      case "disconnect":
        disconnect().then(
          () => say("Wallet disconnected on this device"),
          () => say("Couldn't disconnect. Try again from the account menu."),
        );
        return;
      case "copy-vault":
        if (!vault) return;
        navigator.clipboard.writeText(vault).then(
          () => say("Vault address copied"),
          () => say("Couldn't copy. The address is under Get paid."),
        );
    }
  };

  return (
    <ShellDialogsContext value={dialogs}>
      {children}
      <CommandPalette open={open === "palette"} items={paletteItems({ theme, vault, viewer: viewer.kind })} onClose={closing("palette")} onRun={run} />
      <ReceiveSheet open={open === "receive"} onClose={closing("receive")} />
      <WalletPicker open={open === "connect"} onClose={closing("connect")} />
      <p className="shell-notice" role="status">
        {notice}
      </p>
    </ShellDialogsContext>
  );
}

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Opens search. Wide, it names the shortcut; narrow, it's an icon. */
export function SearchButton({ compact = false }: { compact?: boolean }): ReactNode {
  const { show } = useShellDialogs();
  return (
    <button
      type="button"
      className={compact ? "icon-btn" : "search-btn"}
      onClick={() => show("palette")}
      aria-haspopup="dialog"
      aria-label="Search pages and actions"
      aria-keyshortcuts="Meta+K Control+K /"
    >
      <Search className="i" aria-hidden="true" />
      {!compact && (
        <>
          <span className="search-btn-label">Search</span>
          <kbd>{MAC ? "⌘K" : "Ctrl K"}</kbd>
        </>
      )}
    </button>
  );
}
