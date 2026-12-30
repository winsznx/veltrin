/** Addresses on this site that the router can open without a reload. Markdown, records and files load as themselves. */
export const routable = (href: string): boolean => href.startsWith("/") && !href.startsWith("//") && !/\.\w+(#|$)/.test(href) && !href.startsWith("/records/");
