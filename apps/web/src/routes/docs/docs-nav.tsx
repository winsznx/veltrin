import type { ReactNode } from "react";
import { NavLink } from "react-router";
import { DOC_SECTIONS, docPath } from "../../../../../packages/docs/src/manifest.ts";

/** Every docs page by section, in reading order. */
export function DocsNav({ onPick }: { onPick?: () => void }): ReactNode {
  return (
    <nav className="docs-nav" aria-label="Docs">
      {DOC_SECTIONS.map(({ title, pages }) => (
        <div key={title} className="docs-nav-group">
          <h2>{title}</h2>
          <ul>
            {pages.map(({ slug, title: pageTitle }) => (
              <li key={slug}>
                <NavLink to={docPath(slug)} end onClick={onPick}>
                  {pageTitle}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
