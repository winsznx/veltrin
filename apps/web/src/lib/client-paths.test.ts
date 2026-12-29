import assert from "node:assert/strict";
import { test } from "node:test";
import { clientPathPatterns, type RouteShape } from "./client-paths.ts";

const routes: RouteShape[] = [
  {
    children: [
      { path: "/" },
      { path: "/docs", children: [{ index: true }, { path: ":slug" }] },
      { children: [{ path: "/security" }, { path: "/receipt/:id" }, { path: "*" }] },
      { path: "/app/vault/new", children: [{ index: true }] },
      {
        path: "/app",
        children: [{ index: true }, { path: "pay", children: [{ index: true }, { path: "new" }, { path: ":id" }] }, { path: "*" }],
      },
    ],
  },
];

test("each page the router renders becomes one anchored pattern, with parameters as one segment", () => {
  // #given a router with a landing, docs, a layout of public pages, a page under a focus layout and the app's nested pages
  // #then every page has its pattern and nothing else does
  assert.deepEqual(clientPathPatterns(routes), [
    "^/$",
    "^/app$",
    "^/app/pay$",
    "^/app/pay/[^/]+$",
    "^/app/pay/new$",
    "^/app/vault/new$",
    "^/docs$",
    "^/docs/[^/]+$",
    "^/receipt/[^/]+$",
    "^/security$",
  ]);
});

test("a path that only reaches a catch-all matches no pattern", () => {
  // #given the patterns for that router
  const patterns = clientPathPatterns(routes).map((source) => new RegExp(source));

  // #then an unknown top-level path, an unknown app page and a deeper receipt path all miss
  assert.deepEqual(
    ["/nope-404", "/app/nope/deeper", "/receipt/abc/extra"].map((path) => patterns.some((known) => known.test(path))),
    [false, false, false],
  );
});

test("a dot in a path is matched literally", () => {
  // #given a page whose path holds a dot
  // #then the dot is escaped
  assert.deepEqual(clientPathPatterns([{ path: "/llms.txt" }]), ["^/llms\\.txt$"]);
});
