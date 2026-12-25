import { Search } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { useNavigate } from "react-router";
import { loadSearchIndex } from "virtual:docs";
import type { SEARCH_INDEX } from "virtual:docs/search";
import { searchDocs } from "../../../../../packages/docs/src/search.ts";

type Index = typeof SEARCH_INDEX;
type Loading = { state: "idle" } | { state: "loading" } | { state: "ready"; index: Index } | { state: "failed" };

/** Searches every heading of the docs and jumps to the one picked. The index loads the first time the box is used. */
export function DocsSearch({ inputRef, onPick }: { inputRef?: Ref<HTMLInputElement>; onPick?: () => void }): ReactNode {
  const navigate = useNavigate();
  const id = useId();
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState<Loading>({ state: "idle" });
  const [active, setActive] = useState(0);
  const deferred = useDeferredValue(query);
  const results = useMemo(() => (loading.state === "ready" ? searchDocs(loading.index, deferred, 8) : []), [loading, deferred]);
  const open = query.trim().length > 0;

  const load = (): void => {
    if (loading.state !== "idle" && loading.state !== "failed") return;
    setLoading({ state: "loading" });
    loadSearchIndex().then(
      ({ SEARCH_INDEX: index }) => setLoading({ state: "ready", index }),
      () => setLoading({ state: "failed" }),
    );
  };

  const pick = (path: string): void => {
    setQuery("");
    setActive(0);
    onPick?.();
    void navigate(path);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + results.length) % results.length);
    } else if (event.key === "Enter") {
      const result = results[active];
      if (result) {
        event.preventDefault();
        pick(result.path);
      }
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
  };

  return (
    <div className="docs-search">
      <label className="docs-search-box">
        <Search className="i" aria-hidden="true" />
        <span className="sr-only">Search the docs</span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          placeholder="Search the docs"
          autoComplete="off"
          spellCheck={false}
          aria-expanded={open}
          aria-controls={`${id}-results`}
          aria-autocomplete="list"
          aria-activedescendant={open && results[active] ? `${id}-${active}` : undefined}
          value={query}
          onFocus={load}
          onChange={(event) => {
            load();
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd aria-hidden="true">/</kbd>
      </label>
      {open && (
        <div className="docs-search-results">
          <ul id={`${id}-results`} role="listbox" aria-label="Search results">
            {results.map((result, index) => (
              <li key={result.id} id={`${id}-${index}`} role="option" aria-selected={index === active} onMouseEnter={() => setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(result.path)}>
                <b>{result.title}</b>
                <span>{result.snippet}</span>
              </li>
            ))}
          </ul>
          <p className="docs-search-note" role="status">
            {loading.state === "failed"
              ? "Search didn't load. Check your connection and type again."
              : loading.state !== "ready"
                ? "Loading the index"
                : results.length === 0
                  ? `Nothing in the docs matches "${query.trim()}". Try a shorter word.`
                  : `${results.length} ${results.length === 1 ? "match" : "matches"}`}
          </p>
        </div>
      )}
    </div>
  );
}
