import { readFile } from "node:fs/promises";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import subsetFont from "subset-font";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { InvoiceView } from "./invoices.ts";

const STATUS: Record<string, string> = {
  not_open: "Not open for payment yet",
  open: "Open",
  paying: "Payment on its way",
  partly_paid: "Partly paid",
  paid: "Paid",
};

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 56;
const INK = rgb(0.09, 0.1, 0.12);
const QUIET = rgb(0.42, 0.44, 0.48);
const RULE = rgb(0.86, 0.87, 0.89);

/** One line per column, so a spreadsheet opens the file without guessing. */
const CSV_COLUMNS = ["id", "title", "amount_usdc", "received_usdc", "status", "due_on", "created_at", "pays_into", "paid_from", "checkout"] as const;

const LABEL_WIDTH = 120;

/** 1250.500000 as 1,250.50: at least two decimals, and none that are only zeros past them. */
export function usdc(amount: string): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  const kept = fraction.replace(/0+$/, "").padEnd(2, "0");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${kept}`;
}

const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** A spreadsheet runs a cell that starts with one of these as a formula, so such a cell is kept as text. */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvField(raw: string): string {
  const value = FORMULA_START.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** The vault's invoices as CSV, amounts in USDC with six decimals. */
export function invoicesCsv(invoices: InvoiceView[], checkoutUrl: (id: string) => string): string {
  const rows = invoices.map((invoice) =>
    [
      invoice.id,
      invoice.title,
      invoice.amount,
      invoice.received,
      invoice.status,
      invoice.dueOn ?? "",
      invoice.createdAt,
      invoice.collection,
      invoice.network,
      checkoutUrl(invoice.id),
    ].map(csvField),
  );
  return [CSV_COLUMNS.join(","), ...rows.map((row) => row.join(","))].join("\r\n") + "\r\n";
}

/**
 * Noto Sans, under the SIL Open Font License, which has the Latin letters and marks of Yoruba, Igbo
 * and Hausa, Greek, Cyrillic and the naira sign. A PDF's built-in fonts stop at Western Europe.
 */
async function readFonts(): Promise<Fonts> {
  const file = (path: string): Promise<Buffer> => readFile(new URL(import.meta.resolve(`@expo-google-fonts/noto-sans/${path}`)));
  const [regular, bold] = await Promise.all([file("400Regular/NotoSans_400Regular.ttf"), file("700Bold/NotoSans_700Bold.ttf")]);
  return { regular, bold, shapes: fontkit.create(bold), known: new Set(fontkit.create(regular).characterSet) };
}

interface Fonts {
  regular: Buffer;
  bold: Buffer;
  /** The bold font read, for where it puts each accent. */
  shapes: Font;
  /** Every code point the font can draw. */
  known: ReadonlySet<number>;
}

let fonts: Promise<Fonts> | undefined;

/**
 * A letter typed with its mark stays one glyph and no two letters join into one, since pdf-lib knows
 * the width only of glyphs that stand for a character by themselves.
 */
const LETTER_BY_LETTER = { ccmp: false, liga: false };

/** Everything the PDF prints besides the title is plain ASCII. */
const ASCII = String.fromCharCode(...Array.from({ length: 0x7f - 0x20 }, (_, index) => 0x20 + index));

/** Stands in for a character the font can't draw, such as an emoji. */
const MISSING = "\ufffd";
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/** `value` on one line, with each character the font lacks shown as the replacement mark instead of failing the whole PDF. */
export function drawable(value: string, known: ReadonlySet<number>): string {
  const line = value.normalize("NFC").replace(/[\p{Cc}\s]+/gu, " ");
  return Array.from(graphemes.segment(line), ({ segment }) => (Array.from(segment).every((character) => known.has(character.codePointAt(0)!)) ? segment : MISSING)).join("");
}

/** Writes rows top down, keeping the cursor so callers don't track coordinates. */
class Sheet {
  private y = A4.height - MARGIN;
  private readonly page: PDFPage;
  private readonly regular: PDFFont;
  private readonly bold: PDFFont;
  constructor(page: PDFPage, regular: PDFFont, bold: PDFFont) {
    this.page = page;
    this.regular = regular;
    this.bold = bold;
  }

  text(value: string, size: number, options: { bold?: boolean; color?: typeof INK; gap?: number } = {}): void {
    this.y -= size;
    this.page.drawText(value, { x: MARGIN, y: this.y, size, font: options.bold ? this.bold : this.regular, color: options.color ?? INK });
    this.y -= options.gap ?? size * 0.6;
  }

  pair(label: string, value: string): void {
    const room = A4.width - 2 * MARGIN - LABEL_WIDTH;
    const size = Math.min(10, (10 * room) / this.regular.widthOfTextAtSize(value, 10));
    this.y -= 10;
    this.page.drawText(label, { x: MARGIN, y: this.y, size: 10, font: this.regular, color: QUIET });
    this.page.drawText(value, { x: MARGIN + LABEL_WIDTH, y: this.y, size, font: this.regular, color: INK });
    this.y -= 9;
  }

  /** The title, drawn glyph by glyph because pdf-lib ignores where the font puts an accent over its letter. */
  title(value: string, shapes: Font, size: number, gap: number): void {
    const { glyphs, positions } = shapes.layout(value, LETTER_BY_LETTER);
    const units = positions.reduce((total, { xAdvance }) => total + xAdvance, 0) / shapes.unitsPerEm;
    const scale = Math.min(size, (A4.width - 2 * MARGIN) / units) / shapes.unitsPerEm;
    this.y -= size;
    let x = MARGIN;
    glyphs.forEach(({ codePoints }, index) => {
      const { xAdvance, xOffset, yOffset } = positions[index]!;
      this.page.drawText(String.fromCodePoint(...codePoints), { x: x + xOffset * scale, y: this.y + yOffset * scale, size: scale * shapes.unitsPerEm, font: this.bold, color: INK });
      x += xAdvance * scale;
    });
    this.y -= gap;
  }

  rule(): void {
    this.y -= 10;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: A4.width - MARGIN, y: this.y }, thickness: 0.6, color: RULE });
    this.y -= 18;
  }

  amount(label: string, value: string): void {
    const size = 28;
    this.y -= size;
    this.page.drawText(value, { x: MARGIN, y: this.y, size, font: this.bold, color: INK });
    const width = this.bold.widthOfTextAtSize(value, size);
    this.page.drawText(label, { x: MARGIN + width + 8, y: this.y + 2, size: 12, font: this.regular, color: QUIET });
    this.y -= 16;
  }
}

/** The invoice as a one-page PDF: what is owed, where it is paid and what has arrived. */
export async function invoicePdf(invoice: InvoiceView, checkoutUrl: string): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.setTitle(`Invoice: ${invoice.title}`);
  document.setProducer("Veltrin");
  document.setCreationDate(new Date(invoice.createdAt));
  document.registerFontkit(fontkit);
  const { regular, bold, shapes, known } = await (fonts ??= readFonts());
  const title = drawable(invoice.title, known);
  // pdf-lib's own subsetting drops most of this font's letters, so each file is cut down before it's embedded.
  const embed = async (font: Buffer): Promise<PDFFont> => document.embedFont(await subsetFont(font, ASCII + title, { targetFormat: "truetype" }), { features: LETTER_BY_LETTER });
  const sheet = new Sheet(document.addPage([A4.width, A4.height]), await embed(regular), await embed(bold));

  sheet.text("Veltrin", 14, { bold: true, gap: 28 });
  sheet.text("Invoice", 10, { color: QUIET, gap: 6 });
  sheet.title(title, shapes, 20, 20);
  sheet.amount("USDC", usdc(invoice.amount));
  sheet.rule();
  sheet.pair("Status", STATUS[invoice.status] ?? invoice.status);
  sheet.pair("Received", `${usdc(invoice.received)} USDC`);
  sheet.pair("Due", invoice.dueOn ? day(invoice.dueOn) : "No due date");
  sheet.pair("Issued", day(invoice.createdAt));
  sheet.pair("Invoice number", invoice.id);
  sheet.rule();
  sheet.pair("Pay from", invoice.network);
  sheet.pair("Pays into", invoice.collection);
  sheet.pair("Settles on", invoice.destination);
  sheet.pair("Pay online", checkoutUrl);
  if (invoice.payments.length > 0) {
    sheet.rule();
    sheet.text("Payments", 10, { bold: true, gap: 8 });
    for (const payment of invoice.payments) {
      sheet.pair(day(payment.createdAt), `${usdc(payment.delivered ?? payment.sent ?? "0")} USDC, ${payment.funds.replace("_", " ")}, receipt ${payment.transfer}`);
    }
  }
  sheet.rule();
  sheet.text("USDC arrives through Circle CCTP and settles into the invoice's own address on Stellar.", 8, { color: QUIET });
  sheet.text("Testnet: no real money moves.", 8, { color: QUIET });
  return document.save();
}
