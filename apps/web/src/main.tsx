import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/public.css";
import "./styles/loop.css";
import "./styles/overview.css";
import "./styles/info.css";
import "./styles/docs.css";
import { createRoot, hydrateRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider, type DataRouter } from "react-router";
import { createQueryClient, Root } from "./root.tsx";
import { routes } from "./router.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("no #root element");

const router = createBrowserRouter(routes);
const app = (
  <Root client={createQueryClient()}>
    <RouterProvider router={router} />
  </Root>
);

/** Resolves once the first page's lazy modules and loaders are in, so hydration renders what the build rendered. */
function initialized(data: DataRouter): Promise<void> {
  if (data.state.initialized) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = data.subscribe(({ initialized: done }) => {
      if (!done) return;
      stop();
      resolve();
    });
  });
}

// Public pages arrive prerendered and hydrate. The app's paths get the empty shell and render from scratch,
// as does any page served HTML written for another path.
if (root.dataset.path === location.pathname) {
  await initialized(router);
  hydrateRoot(root, app);
} else {
  createRoot(root).render(app);
}
