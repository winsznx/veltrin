/** The parts of a router entry this reads. React Router's RouteObject fits, and tests can pass plain objects. */
export interface RouteShape {
  path?: string;
  index?: boolean;
  children?: readonly RouteShape[];
}

const join = (parent: string, path: string): string => (path.startsWith("/") ? path : `${parent === "/" ? "" : parent}/${path}`);

const pattern = (path: string): string =>
  `^${path
    .split("/")
    .map((segment) => (segment.startsWith(":") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("/")}$`;

/**
 * Every path the router answers with a page of its own, as an anchored regex source for the host's routes.
 * Catch-all `*` entries are left out, so a path that would only reach "There's no page here" matches none.
 */
export function clientPathPatterns(routes: readonly RouteShape[], parent = ""): string[] {
  const found = routes.flatMap((route): string[] => {
    if (route.path === "*") return [];
    const here = route.path === undefined ? parent : join(parent, route.path);
    if (route.index) return [pattern(here || "/")];
    if (route.children) return clientPathPatterns(route.children, here);
    return route.path === undefined ? [] : [pattern(here)];
  });
  return [...new Set(found)].sort();
}
