import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { drawable, invoicePdf, invoicesCsv, usdc } from "./invoice-export.ts";
import type { InvoiceView } from "./invoices.ts";

const invoice = (changes: Partial<InvoiceView> = {}): InvoiceView => ({
  id: "6f1c2b9e-1d4a-4c8e-9b1a-2f3e4d5c6b7a",
  vault: "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR",
  title: "Design work for December",
  amount: "1250.000000",
  dueOn: "2027-01-05",
  createdAt: "2026-12-24T12:00:00.000Z",
  collection: "CBKZFI3WXYHWULGKZM5NYYVUWVOVVQQH2CU6HE34WMW6MGCZEJ7ENNSV",
  network: "Base Sepolia or Ethereum Sepolia",
  destination: "Stellar testnet",
  status: "partly_paid",
  received: "500.000000",
  splitWarning: null,
  payments: [
    { transfer: "0d2f8a51-7c3e-4b6a-8f9d-1e2c3b4a5d6e", state: "RECONCILED", funds: "delivered", sent: "500.000000", delivered: "500.000000", createdAt: "2026-12-26T09:30:00.000Z" },
  ],
  ...changes,
});
const checkout = (id: string) => `https://veltrin.xyz/checkout/${id}`;

test("the CSV has one header and one row per invoice, with amounts as they are owed", () => {
  // #given two invoices
  const csv = invoicesCsv([invoice(), invoice({ id: "second", amount: "10.000000" })], checkout);

  // #when it is split into lines
  const [header, first, second, end] = csv.split("\r\n");

  // #then the columns name what they hold and each invoice keeps its own amount
  assert.equal(header, "id,title,amount_usdc,received_usdc,status,due_on,created_at,pays_into,paid_from,checkout");
  assert.ok(first!.includes(",1250.000000,500.000000,partly_paid,2027-01-05,"));
  assert.ok(second!.startsWith("second,"));
  assert.equal(end, "");
});

test("a title with a comma or a quote stays one field", () => {
  // #given a title a naive join would split
  const csv = invoicesCsv([invoice({ title: 'Logo, "final" round' })], checkout);

  // #then it is quoted, with its quotes doubled
  assert.ok(csv.includes(',"Logo, ""final"" round",'));
});

test("a title that starts like a formula is kept as text, so a spreadsheet won't run it", () => {
  // #given an invoice titled with a spreadsheet formula
  const title = '=HYPERLINK("http://x","pay")';
  // #when it is exported
  const csv = invoicesCsv([invoice({ title })], checkout);
  // #then the cell starts with a quote mark and stays one field
  assert.ok(csv.includes(',"\'=HYPERLINK(""http://x"",""pay"")",'));
});

test("the PDF is one A4 page titled after the invoice", async () => {
  // #given an invoice with a payment
  const bytes = await invoicePdf(invoice(), checkout(invoice().id));

  // #when a PDF reader opens it
  const opened = await PDFDocument.load(bytes);

  // #then it is a single A4 page that names the invoice
  assert.equal(opened.getPageCount(), 1);
  assert.deepEqual(opened.getPage(0).getSize(), { width: 595.28, height: 841.89 });
  assert.equal(opened.getTitle(), "Invoice: Design work for December");
});

test("an unpaid invoice with no due date still makes a PDF", async () => {
  // #given an invoice nobody has paid and that has no due date
  const bytes = await invoicePdf(invoice({ payments: [], status: "open", received: "0", dueOn: null }), checkout("x"));

  // #then it opens
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test("amounts print with thousands separators and no trailing zeros past the cents", () => {
  // #then each amount reads as a person writes it
  assert.deepEqual(["1250.000000", "0.500000", "1234567.123400", "7"].map(usdc), ["1,250.00", "0.50", "1,234,567.1234", "7.00"]);
});

for (const title of ["Àṣẹ́ọlá Ọ̀ṣundé, ₦45,000 deposit", "Счёт за декабрь", "Τιμολόγιο", "Zażółć gęślą jaźń", "Logo 🎨 for 東京", "Two\nlines\tand a tab"]) {
  test(`an invoice titled ${JSON.stringify(title)} makes a PDF`, async () => {
    // #when it is printed
    const bytes = await invoicePdf(invoice({ title }), checkout("x"));

    // #then a PDF reader opens it and finds the title as it was typed
    assert.equal((await PDFDocument.load(bytes)).getTitle(), `Invoice: ${title}`);
  });
}

test("the PDF carries only the letters it uses, not the whole font", async () => {
  // #given an invoice in Yoruba, whose two full fonts would be over a megabyte
  const bytes = await invoicePdf(invoice({ title: "Ìwé owó" }), checkout("x"));

  // #then the file stays small
  assert.ok(bytes.length < 100_000, `${bytes.length} bytes`);
});

test("each character the font can't draw becomes one replacement mark, and a letter keeps its marks", () => {
  // #given a font that knows a, e with a dot below, a combining acute and the space
  const known = new Set(Array.from("a\u1eb9\u0301 ").map((character) => character.codePointAt(0)!));

  // #then a family emoji of several code points is one mark, and the marked letter is untouched
  assert.equal(drawable("a \u1eb9\u0301 \u{1f468}\u200d\u{1f469}\u200d\u{1f467}", known), "a \u1eb9\u0301 \ufffd");
});
