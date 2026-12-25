import { useEffect, useState, type ReactNode } from "react";

interface Heading {
  id: string;
  text: string;
  depth: number;
}

/** The page's headings beside it, marking the one being read. */
export function DocToc({ headings }: { headings: readonly Heading[] }): ReactNode {
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const elements = headings.flatMap(({ id }) => document.getElementById(id) ?? []);
    if (elements.length === 0) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const first = elements.find(({ id }) => visible.has(id));
        if (first) setCurrent(first.id);
      },
      { rootMargin: "0px 0px -70% 0px" },
    );
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [headings]);

  if (headings.length === 0) return null;
  return (
    <nav className="doc-toc" aria-label="On this page">
      <p>On this page</p>
      <ol>
        {headings.map(({ id, text, depth }) => (
          <li key={id} className={depth === 3 ? "is-sub" : undefined}>
            <a href={`#${id}`} aria-current={current === id ? "location" : undefined}>
              {text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
