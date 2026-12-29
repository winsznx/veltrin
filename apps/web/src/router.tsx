import { Compass } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Link, Navigate, Outlet, useRouteError, type RouteObject } from "react-router";
import { HeadSync } from "./lib/head.tsx";
import { useSession } from "./lib/session.tsx";
import { Landing } from "./routes/landing/landing.tsx";
import type { RouteHandle } from "./shell/app-gate.tsx";
import { AppBooting, AppShell } from "./shell/app-shell.tsx";
import { FocusBooting, FocusShell } from "./shell/focus-shell.tsx";
import { PublicShell } from "./shell/public-shell.tsx";
import { EmptyState, ErrorState } from "./ui/states.tsx";

/** Loads a route's module on first visit and picks its named export. */
function page<M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M): RouteObject["lazy"] {
  return async () => ({ Component: (await load())[name] as () => ReactNode });
}

function RouteError(): ReactNode {
  const error = useRouteError();
  return (
    <div className="route-error">
      <ErrorState title="This page didn't load" error={error} retry={() => window.location.reload()} />
    </div>
  );
}

function NotFound(): ReactNode {
  return (
    <EmptyState
      icon={Compass}
      title="There's no page here"
      actions={
        <>
          <Link className="btn btn-signal" to="/">
            Go to the start
          </Link>
          <Link className="btn btn-quiet" to="/demo">
            Open the demo
          </Link>
        </>
      }
    >
      The link may be old, or a receipt ID may be mistyped.
    </EmptyState>
  );
}

/** /demo opens the funded demo vault, watch-only. No sign-up, no wallet needed. */
function Demo(): ReactNode {
  const { watchDemo, viewer } = useSession();
  useEffect(() => {
    if (viewer.kind !== "demo") watchDemo();
  }, [viewer.kind, watchDemo]);
  return viewer.kind === "demo" ? <Navigate to="/app" replace /> : null;
}

/** Holds the page's height while the first lazy route loads, so nothing jumps when it arrives. */
function Booting(): ReactNode {
  return <div className="booting" aria-busy="true" />;
}

const WITHOUT_VAULT: RouteHandle = { withoutVault: true };

/** Wraps every page, so the head follows each move. */
function Frame(): ReactNode {
  return (
    <>
      <HeadSync />
      <Outlet />
    </>
  );
}

const pages: RouteObject[] = [
  { path: "/", element: <Landing />, errorElement: <RouteError /> },
  {
    path: "/docs",
    lazy: page(() => import("./routes/docs/docs-shell.tsx"), "DocsShell"),
    errorElement: <RouteError />,
    hydrateFallbackElement: <Booting />,
    children: [
      { index: true, lazy: () => import("./routes/docs/doc-page.tsx") },
      { path: ":slug", lazy: () => import("./routes/docs/doc-page.tsx") },
    ],
  },
  { path: "/demo", element: <Demo /> },
  {
    element: <PublicShell />,
    errorElement: <RouteError />,
    hydrateFallbackElement: <Booting />,
    children: [
      { path: "/security", lazy: page(() => import("./routes/public/security.tsx"), "Security") },
      { path: "/about", lazy: page(() => import("./routes/public/about.tsx"), "About") },
      { path: "/status", lazy: page(() => import("./routes/public/status.tsx"), "StatusPage") },
      { path: "/limits", lazy: page(() => import("./routes/public/limits.tsx"), "Limits") },
      { path: "/sources", lazy: page(() => import("./routes/public/sources.tsx"), "Sources") },
      { path: "/checkout/:id", lazy: page(() => import("./routes/public/checkout.tsx"), "Checkout") },
      { path: "/receipt/:id", lazy: page(() => import("./routes/public/receipt.tsx"), "PublicReceipt") },
      { path: "*", element: <NotFound /> },
    ],
  },
  {
    element: <FocusShell />,
    errorElement: <RouteError />,
    hydrateFallbackElement: <FocusBooting />,
    children: [
      { path: "/start", lazy: page(() => import("./routes/public/start.tsx"), "Start") },
      { path: "/connect", lazy: page(() => import("./routes/public/connect.tsx"), "Connect") },
      { path: "/recover", lazy: page(() => import("./routes/public/recover.tsx"), "Recover") },
    ],
  },
  {
    path: "/app/vault/new",
    element: <FocusShell gated />,
    handle: WITHOUT_VAULT,
    errorElement: <RouteError />,
    hydrateFallbackElement: <FocusBooting />,
    children: [{ index: true, lazy: page(() => import("./routes/app/vault-new.tsx"), "VaultNew") }],
  },
  {
    path: "/app",
    element: <AppShell />,
    errorElement: <RouteError />,
    hydrateFallbackElement: <AppBooting />,
    children: [
      { index: true, lazy: page(() => import("./routes/app/overview.tsx"), "Overview") },
      { path: "fund", lazy: page(() => import("./routes/app/fund.tsx"), "Fund") },
      {
        path: "pay",
        children: [
          { index: true, element: <Navigate to="new" replace /> },
          { path: "new", lazy: page(() => import("./routes/app/pay-new.tsx"), "PayNew") },
          { path: "scheduled", lazy: page(() => import("./routes/app/pay-scheduled.tsx"), "PayScheduled") },
          { path: ":id", lazy: page(() => import("./routes/app/pay-detail.tsx"), "PayDetail") },
        ],
      },
      { path: "receive", lazy: page(() => import("./routes/app/receive.tsx"), "Receive") },
      {
        path: "invoices",
        children: [
          { index: true, element: <Navigate to="/app/receive" replace /> },
          { path: "new", lazy: page(() => import("./routes/app/invoice-new.tsx"), "InvoiceNew") },
          { path: ":id", lazy: page(() => import("./routes/app/invoice-detail.tsx"), "InvoiceDetail") },
        ],
      },
      { path: "credit", lazy: page(() => import("./routes/app/credit.tsx"), "Credit") },
      { path: "rules", lazy: page(() => import("./routes/app/rules.tsx"), "Rules") },
      {
        path: "activity",
        children: [
          { index: true, lazy: page(() => import("./routes/app/activity.tsx"), "Activity") },
          { path: ":id", lazy: page(() => import("./routes/app/activity-detail.tsx"), "ActivityDetail") },
        ],
      },
      { path: "settings", handle: WITHOUT_VAULT, lazy: page(() => import("./routes/app/settings.tsx"), "SettingsPage") },
      { path: "*", element: <NotFound /> },
    ],
  },
];

export const routes: RouteObject[] = [{ element: <Frame />, children: pages }];
