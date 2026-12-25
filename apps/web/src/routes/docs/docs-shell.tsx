import { BookOpen, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Outlet, ScrollRestoration, useLocation } from "react-router";
import { FooterBand, PublicNav } from "../../shell/public-shell.tsx";
import { DocsNav } from "./docs-nav.tsx";
import { DocsSearch } from "./docs-search.tsx";

const typing = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** The site's nav and footer around the docs: the page list and search beside the page, or in a drawer on phones. */
export function DocsShell(): ReactNode {
  const [drawer, setDrawer] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (drawer && !element.open) element.showModal();
    if (!drawer && element.open) element.close();
    document.documentElement.classList.toggle("docs-locked", drawer);
    return () => document.documentElement.classList.remove("docs-locked");
  }, [drawer]);

  useEffect(() => {
    const focusSearch = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      const box = search.current;
      if (!box || box.offsetParent === null) return;
      event.preventDefault();
      box.focus();
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  return (
    <div className="public docs-site">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PublicNav />
      <div className="docs-bar">
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setDrawer(true)} aria-haspopup="dialog" aria-expanded={drawer}>
          <BookOpen className="i" aria-hidden="true" />
          Docs menu
        </button>
      </div>
      <div className="docs-frame">
        <aside className="docs-side">
          <DocsSearch inputRef={search} />
          <DocsNav />
        </aside>
        <main id="main" className="docs-main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <dialog ref={dialog} className="docs-drawer" aria-label="Docs menu" onClose={() => setDrawer(false)} onClick={(event) => event.target === dialog.current && setDrawer(false)}>
        <div className="docs-drawer-panel">
          <div className="docs-drawer-head">
            <b>Docs</b>
            <button type="button" className="icon-btn" onClick={() => setDrawer(false)} aria-label="Close the docs menu">
              <X className="i" aria-hidden="true" />
            </button>
          </div>
          {drawer && <DocsSearch key={pathname} onPick={() => setDrawer(false)} />}
          <DocsNav onPick={() => setDrawer(false)} />
        </div>
      </dialog>
      <FooterBand />
      <ScrollRestoration />
    </div>
  );
}
