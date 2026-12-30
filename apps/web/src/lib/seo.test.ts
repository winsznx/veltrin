import assert from "node:assert/strict";
import { test } from "node:test";
import { metaFor, PUBLIC_PAGES } from "./seo.ts";

const OPENED_FROM_LINKS = ["/demo", "/start", "/recover", "/connect"];

test("every public page has a title, a description and an address of its own", () => {
  // #given every page crawlers may index
  // #when their titles, descriptions and paths are counted
  const distinct = [new Set(PUBLIC_PAGES.map(({ title }) => title)), new Set(PUBLIC_PAGES.map(({ description }) => description)), new Set(PUBLIC_PAGES.map(({ path }) => path))];
  // #then none repeats
  assert.deepEqual(distinct.map(({ size }) => size), [PUBLIC_PAGES.length, PUBLIC_PAGES.length, PUBLIC_PAGES.length]);
});

test("the pages the browser draws are public, each with its own share image", () => {
  // #given the demo, both passkey pages and the wallet list
  // #when their heads are read
  const images = OPENED_FROM_LINKS.map((path) => metaFor(path)).filter(({ indexed }) => indexed).map(({ image }) => image);
  // #then each is indexed with an image no other has
  assert.equal(new Set(images).size, OPENED_FROM_LINKS.length);
});

test("every title says testnet", () => {
  // #given the public pages, an app page, a receipt and a path with no page
  const titles = [...PUBLIC_PAGES.map(({ title }) => title), ...["/app/credit", "/receipt/1", "/nope"].map((path) => metaFor(path).title)];
  // #when the ones that don't mention testnet are picked out
  const silent = titles.filter((title) => !title.includes("testnet"));
  // #then there are none
  assert.deepEqual(silent, []);
});

test("an app page names itself in the tab and stays out of search", () => {
  // #given the schedules page
  // #when its head is read
  const { title, indexed } = metaFor("/app/pay/scheduled");
  // #then it has its own title and isn't indexed
  assert.deepEqual([title, indexed], ["Scheduled payments | Veltrin testnet", false]);
});

test("a path with no page says so in the tab", () => {
  // #given a path no route answers
  // #when its head is read, #then the title says there's no page
  assert.equal(metaFor("/no-such-page").title, "Page not found | Veltrin testnet");
});
