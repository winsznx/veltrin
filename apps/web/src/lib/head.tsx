import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router";
import { SITE_URL } from "../../../../packages/docs/src/manifest.ts";
import { metaFor } from "./seo.ts";

function setTag(selector: string, create: () => HTMLElement, attribute: string, value: string | null): void {
  let element = document.head.querySelector<HTMLElement>(selector);
  if (value === null) {
    element?.remove();
    return;
  }
  if (!element) {
    element = create();
    document.head.append(element);
  }
  element.setAttribute(attribute, value);
}

const meta = (key: "name" | "property", name: string) => (): HTMLElement => {
  const element = document.createElement("meta");
  element.setAttribute(key, name);
  return element;
};

const link = (rel: string, type?: string) => (): HTMLElement => {
  const element = document.createElement("link");
  element.rel = rel;
  if (type) element.type = type;
  return element;
};

/** Keeps the head in step with the page after a client-side move. The build writes the first page's head itself. */
export function HeadSync(): ReactNode {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = metaFor(pathname);
    const url = `${SITE_URL}${page.path}`;
    document.title = page.title;
    setTag('meta[name="description"]', meta("name", "description"), "content", page.description);
    setTag('link[rel="canonical"]', link("canonical"), "href", page.indexed ? url : null);
    setTag('meta[name="robots"]', meta("name", "robots"), "content", page.indexed ? null : "noindex, nofollow");
    setTag('link[rel="alternate"][type="text/markdown"]', link("alternate", "text/markdown"), "href", page.markdown ?? null);
    setTag('meta[property="og:title"]', meta("property", "og:title"), "content", page.title);
    setTag('meta[property="og:description"]', meta("property", "og:description"), "content", page.description);
    setTag('meta[property="og:url"]', meta("property", "og:url"), "content", url);
    setTag('meta[property="og:image"]', meta("property", "og:image"), "content", page.image);
    setTag('meta[name="twitter:title"]', meta("name", "twitter:title"), "content", page.title);
    setTag('meta[name="twitter:description"]', meta("name", "twitter:description"), "content", page.description);
    setTag('meta[name="twitter:image"]', meta("name", "twitter:image"), "content", page.image);
  }, [pathname]);
  return null;
}
