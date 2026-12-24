import { renderToString } from "react-dom/server";
import { createMemoryRouter } from "react-router";
import { createQueryClient, Root } from "./root.tsx";
import { routes } from "./router.tsx";

/** The landing's first render as HTML, before any live data, for the build to put in index.html. */
export function renderLanding(): string {
  return renderToString(<Root client={createQueryClient()} router={createMemoryRouter(routes, { initialEntries: ["/"] })} />);
}
