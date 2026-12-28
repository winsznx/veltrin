import {
  Activity,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  CalendarClock,
  CircleHelp,
  CirclePlus,
  Copy,
  CornerDownLeft,
  Eye,
  FilePlus,
  Gauge,
  House,
  LogOut,
  Moon,
  QrCode,
  Receipt,
  Ruler,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Split,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { searchPalette, type PaletteItem } from "./palette-items.ts";

const ICONS: Record<string, LucideIcon> = {
  home: House,
  pay: Send,
  scheduled: CalendarClock,
  "get-paid": ArrowDownLeft,
  invoice: FilePlus,
  credit: Gauge,
  fund: CirclePlus,
  activity: Receipt,
  rules: Split,
  settings: Settings,
  help: CircleHelp,
  status: Activity,
  security: ShieldCheck,
  limits: Ruler,
  receive: QrCode,
  "copy-vault": Copy,
  theme: Moon,
  connect: Wallet,
  "watch-demo": Eye,
  disconnect: LogOut,
};

const GROUPS = [
  { kind: "page", label: "Pages" },
  { kind: "action", label: "Actions" },
] as const;

function Tile({ item }: { item: PaletteItem }): ReactNode {
  const Icon = ICONS[item.key] ?? Search;
  return (
    <span className="palette-tile" aria-hidden="true">
      <Icon className="i" />
    </span>
  );
}

/**
 * Search over every page and action. The input keeps focus while the arrow keys move through a grouped
 * listbox, Enter runs the highlighted item, and Escape closes the native dialog, which hands focus back.
 */
export function CommandPalette({
  open,
  items,
  onClose,
  onRun,
}: {
  open: boolean;
  items: readonly PaletteItem[];
  onClose: () => void;
  onRun: (item: PaletteItem) => void;
}): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const base = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const found = searchPalette(items, query);
  const shown = GROUPS.flatMap(({ kind }) => found.filter((item) => item.kind === kind));
  const current = shown[Math.min(active, shown.length - 1)] ?? null;
  const optionId = (index: number): string => `${base}-option-${index}`;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const move = (to: number): void => {
    const next = (to + shown.length) % shown.length;
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (shown.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Home" && event.ctrlKey) {
      event.preventDefault();
      move(0);
    } else if (event.key === "End" && event.ctrlKey) {
      event.preventDefault();
      move(shown.length - 1);
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      onRun(current);
    }
  };

  return (
    <dialog
      ref={ref}
      className="dialog palette-dialog"
      aria-label="Search"
      onClose={() => {
        setQuery("");
        setActive(0);
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="palette">
        <div className="palette-search">
          <Search className="i" aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            aria-label="Search pages and actions"
            aria-expanded="true"
            aria-controls={`${base}-list`}
            aria-autocomplete="list"
            aria-activedescendant={current ? optionId(shown.indexOf(current)) : undefined}
            placeholder="Search pages and actions"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>
        <p role="status" className="sr-only">
          {shown.length === 0 ? "No results" : `${shown.length} ${shown.length === 1 ? "result" : "results"}`}
        </p>
        <div className="palette-body">
          <div id={`${base}-list`} role="listbox" aria-label="Results" className="palette-list">
            {shown.length === 0 && (
              <p className="palette-empty">
                Nothing matches “{query.trim()}”. Try a page, like Credit or Pay, or an action, like Receive.
              </p>
            )}
            {GROUPS.map(({ kind, label }) => {
              const group = shown.filter((item) => item.kind === kind);
              if (group.length === 0) return null;
              return (
                <div key={kind} role="group" aria-labelledby={`${base}-${kind}`} className="palette-group">
                  <p id={`${base}-${kind}`} role="presentation" className="palette-group-label">
                    {label}
                  </p>
                  {group.map((item) => {
                    const index = shown.indexOf(item);
                    const selected = item === current;
                    return (
                      <div
                        key={item.key}
                        id={optionId(index)}
                        role="option"
                        aria-selected={selected}
                        className="palette-option"
                        onPointerMove={() => index !== active && setActive(index)}
                        onClick={() => onRun(item)}
                      >
                        <Tile item={item} />
                        <span className="palette-option-text">
                          <b>{item.label}</b>
                          <small>{item.description}</small>
                        </span>
                        {selected && <CornerDownLeft className="i palette-enter" aria-hidden="true" />}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {current && (
            <aside className="palette-preview" aria-label="Preview">
              <Tile item={current} />
              <h3>{current.label}</h3>
              <p>{current.description}.</p>
              <p className="palette-preview-meta">{current.kind === "page" ? `Opens ${current.to}` : "Runs here. Enter to run it."}</p>
            </aside>
          )}
        </div>
        <footer className="palette-foot" aria-hidden="true">
          <span>
            <kbd>
              <ArrowUp className="i" />
            </kbd>
            <kbd>
              <ArrowDown className="i" />
            </kbd>
            to move
          </span>
          <span>
            <kbd>Enter</kbd>
            to open
          </span>
          <span>
            <kbd>Esc</kbd>
            to close
          </span>
        </footer>
      </div>
  </dialog>
  );
}
