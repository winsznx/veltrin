import { ArrowLeft, ArrowRight, Compass, FileText } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { data, isRouteErrorResponse, Link, redirect, useLoaderData, useNavigate, useRouteError, type LoaderFunctionArgs } from "react-router";
import { HEADINGS, PAGES } from "virtual:docs";
import { DOC_PAGES, INTRODUCTION_SLUG, findDocPage, type DocEntry } from "../../../../../packages/docs/src/manifest.ts";
import { EmptyState, ErrorState } from "../../ui/states.tsx";
import { DocToc } from "./doc-toc.tsx";

interface DocData {
  page: DocEntry;
  html: string;
  headings: (typeof HEADINGS)[string];
  previous: DocEntry | null;
  next: DocEntry | null;
}

export async function loader({ params }: LoaderFunctionArgs): Promise<DocData> {
  if (params.slug === INTRODUCTION_SLUG) throw redirect("/docs");
  const slug = params.slug ?? INTRODUCTION_SLUG;
  const page = findDocPage(slug);
  const load = PAGES[slug];
  if (!page || !load) throw data("No docs page has this address.", { status: 404 });
  const { html } = await load();
  const at = DOC_PAGES.indexOf(page);
  return { page, html, headings: HEADINGS[slug] ?? [], previous: DOC_PAGES[at - 1] ?? null, next: DOC_PAGES[at + 1] ?? null };
}

/** Addresses on this site that the router can open without a reload. Markdown, records and files load as themselves. */
const routable = (href: string): boolean => href.startsWith("/") && !href.startsWith("//") && !/\.\w+(#|$)/.test(href) && !href.startsWith("/records/");

export function Component(): ReactNode {
  const { page, html, headings, previous, next } = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  const followLink = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    const href = anchor?.getAttribute("href");
    if (!href || anchor?.target || !routable(href)) return;
    event.preventDefault();
    void navigate(href);
  };

  return (
    <div className="doc-layout">
      <article className="doc" aria-labelledby="doc-title">
        <header className="doc-head">
          <p className="label">{page.section}</p>
          <h1 id="doc-title">{page.title}</h1>
          <p className="doc-lead">{page.description}</p>
          <a className="doc-md" href={`/docs/${page.slug}.md`} type="text/markdown">
            <FileText className="i" aria-hidden="true" />
            View as Markdown
          </a>
        </header>
        {headings.length > 0 && (
          <details className="doc-toc-fold">
            <summary>On this page</summary>
            <ol>
              {headings.map(({ id, text, depth }) => (
                <li key={id} className={depth === 3 ? "is-sub" : undefined}>
                  <a href={`#${id}`}>{text}</a>
                </li>
              ))}
            </ol>
          </details>
        )}
        <div className="doc-body prose" onClick={followLink} dangerouslySetInnerHTML={{ __html: html }} />
        <nav className="doc-pager" aria-label="Previous and next page">
          {previous ? (
            <Link to={previous.path} rel="prev">
              <span>
                <ArrowLeft className="i" aria-hidden="true" />
                Previous
              </span>
              <b>{previous.title}</b>
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link to={next.path} rel="next" className="is-next">
              <span>
                Next
                <ArrowRight className="i" aria-hidden="true" />
              </span>
              <b>{next.title}</b>
            </Link>
          )}
        </nav>
      </article>
      <DocToc key={page.slug} headings={headings} />
    </div>
  );
}

export function ErrorBoundary(): ReactNode {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <EmptyState
        icon={Compass}
        title="There's no docs page here"
        actions={
          <Link className="btn btn-signal" to="/docs">
            Go to the docs
          </Link>
        }
      >
        The link may be old. Search the docs or pick a page from the list.
      </EmptyState>
    );
  }
  return <ErrorState title="This page didn't load" error={error} retry={() => window.location.reload()} />;
}
