import assert from "node:assert/strict";
import { test } from "node:test";
import { routable } from "./routable.ts";

test("the router takes the site's own pages and leaves the rest to the browser", () => {
  // #given a page, one with an anchor, a file, a record, another host and an outside link
  const links = ["/docs/faq", "/docs/faq#fees", "/docs/faq.md", "/records/rent", "//other.example", "https://stellar.org"];
  // #then only the pages are routed
  assert.deepEqual(links.map(routable), [true, true, false, false, false, false]);
});
