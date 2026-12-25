import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * زرار الطباعة لازم يبان زرار.
 *
 * The voucher row in the treasury screen had a print control: a 16px printer
 * icon with no text, sitting in a row where every other action reads «تعديل»,
 * «عكس», «حذف». The tester walked the row and reported that the voucher had no
 * print button at all, and the voucher's edit dialog really had none. An icon
 * with nothing next to it is not a button a person finds, so every print
 * control on a document screen has to say what it does.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const sources = [...walk("src/app"), ...walk("src/components")].map((rel) => ({
  rel,
  text: fs.readFileSync(path.join(process.cwd(), rel), "utf8"),
}));

/** The anchors that hold a printer icon, as source text. */
function printAnchors(text: string): string[] {
  const blocks: string[] = [];
  for (const match of text.matchAll(/<a\b/g)) {
    const end = text.indexOf("</a>", match.index);
    if (end < 0) continue;
    const block = text.slice(match.index, end);
    if (block.includes("<Printer")) blocks.push(block);
  }
  return blocks;
}

describe("a print control says what it prints", () => {
  it("no print anchor is an icon on its own", () => {
    const iconOnly: string[] = [];
    for (const { rel, text } of sources) {
      for (const block of printAnchors(text)) {
        // The menu items inside PrintMenu carry their label through labelAr /
        // labelEn, which is still words on the screen.
        const labelled = /\{t\(/.test(block) || /labelAr|labelEn/.test(block);
        if (!labelled) iconOnly.push(`${rel}: ${block.slice(0, 80).replace(/\s+/g, " ")}`);
      }
    }
    expect(iconOnly).toEqual([]);
  });

  it("the treasury row prints the voucher and says so", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/treasury/page.tsx"), "utf8");
    const anchors = printAnchors(page);
    // One in the row, one in the edit dialog: the voucher is printed from both.
    expect(anchors.length).toBeGreaterThanOrEqual(2);
    for (const block of anchors) {
      expect(block).toContain("/print/voucher/");
      expect(block).toContain("<span>");
    }
    expect(page).toContain('<span>{t("treasury.print")}</span>');
    expect(page).toContain('<span>{t("ui.printTheVoucher")}</span>');
  });

  it("the voucher number itself opens the printed voucher", () => {
    // The actions cell is the last column of a wide table: its first control is
    // the one the edge cuts off, so the row's print control lives at the start
    // of the row as well, on the voucher number.
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/treasury/page.tsx"), "utf8");
    const start = page.indexOf("px-4 py-3 font-mono text-xs font-semibold");
    const end = page.indexOf('t("ui.sharedTreasury")');
    const numberCell = page.slice(start, end);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(numberCell).toContain("/print/voucher/");
    expect(numberCell).toContain('t("ui.printTheVoucher")');
    expect(numberCell).toContain("<span>{tx.voucherNumber}</span>");
  });

  it("the row actions wrap instead of being cut off by the table edge", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/treasury/page.tsx"), "utf8");
    expect(page).toContain("flex flex-wrap items-center justify-center gap-1");
  });

  it("the voucher edit dialog carries the print control", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/treasury/page.tsx"), "utf8");
    const dialogStart = page.indexOf("{editTx && (");
    expect(dialogStart).toBeGreaterThan(0);
    const dialog = page.slice(dialogStart, page.indexOf("{reverseTx && ("));
    expect(dialog).toContain("/print/voucher/");
    expect(dialog).toContain('t("ui.printTheVoucher")');
  });

  it("the settlement row prints with a label, like the expense row", () => {
    for (const file of ["settlements", "expenses"]) {
      const page = fs.readFileSync(path.join(process.cwd(), `src/app/(dashboard)/${file}/page.tsx`), "utf8");
      const anchors = printAnchors(page);
      expect(anchors.length, `${file} has no print control`).toBeGreaterThan(0);
      for (const block of anchors) expect(block).toContain("{t(");
    }
  });

  it("sale, purchase and return rows each have a print control", () => {
    const expectations: Record<string, string> = {
      sales: 'type="sale"',
      purchases: 'type="purchase"',
      returns: 'type="return"',
    };
    for (const [file, marker] of Object.entries(expectations)) {
      const page = fs.readFileSync(path.join(process.cwd(), `src/app/(dashboard)/${file}/page.tsx`), "utf8");
      expect(page, `${file} has no row print control`).toContain(`<PrintMenu ${marker}`);
    }
  });
});

describe("exporting an empty screen says so", () => {
  it("the journal refuses an empty export with a message instead of a blank file", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"), "utf8");
    const body = page.slice(page.indexOf("const exportCsv = () =>"));
    const guard = body.indexOf('t("common.nothingToExport")');
    const write = body.indexOf("exportRowsToCsv(");
    expect(guard).toBeGreaterThan(-1);
    // The message comes before any file is written, and the write is skipped.
    expect(guard).toBeLessThan(write);
    expect(body).toContain("return;");
  });
});
