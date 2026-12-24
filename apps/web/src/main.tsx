import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/public.css";
import "./styles/loop.css";
import "./styles/overview.css";
import { createRoot, hydrateRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { createQueryClient, Root } from "./root.tsx";
import { routes } from "./router.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("no #root element");

const app = <Root client={createQueryClient()} router={createBrowserRouter(routes)} />;

// Only / is prerendered. Any other path gets the empty shell and renders from scratch.
if (root.hasChildNodes() && location.pathname === "/") hydrateRoot(root, app);
else createRoot(root).render(app);
