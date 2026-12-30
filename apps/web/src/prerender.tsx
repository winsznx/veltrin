import { renderToString } from "react-dom/server";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { clientPathPatterns } from "./lib/client-paths.ts";
import { createQueryClient, Root } from "./root.tsx";
import { routes } from "./router.tsx";

export { headTags, PRIVATE_PAGE, RENDERED_PAGES, SHELL_PAGES, SITE_CARDS } from "./lib/seo.ts";

/** The paths the app answers with a page, so the host can answer every other path 404. */
export const CLIENT_PATHS = clientPathPatterns(routes);

const handler = createStaticHandler(routes);

/** One public page's first render as HTML, before any live data, with its lazy modules and loaders resolved. */
export async function renderPage(path: string): Promise<string> {
  const context = await handler.query(new Request(`https://veltrin.xyz${path}`));
  if (context instanceof Response) throw new Error(`${path} answered ${context.status} instead of a page`);
  if (context.statusCode !== 200) throw new Error(`${path} rendered with status ${context.statusCode}`);
  const router = createStaticRouter(handler.dataRoutes, context);
  return renderToString(
    <Root client={createQueryClient()}>
      <StaticRouterProvider router={router} context={context} hydrate={false} />
    </Root>,
  );
}
