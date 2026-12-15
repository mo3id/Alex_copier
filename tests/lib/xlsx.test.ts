import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildXlsx } from "@/lib/xlsx";

describe("real xlsx export", () => {
  it("writes a zip workbook with the sheet rows and a frozen header", () => {
    const bytes = buildXlsx(["الاسم", "المبلغ"], [["أحمد", "1000"]]);

    // ZIP local file header magic: PK\x03\x04.
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]),
    );

    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain("الاسم");
    // Plain numbers stay numeric cells so Excel can sum them.
    expect(sheet).toContain("<v>1000</v>");
  });

  it("escapes xml characters instead of creating formulas", () => {
    const bytes = buildXlsx(["h"], [["<b>&</b>"], ["=1+1"]]);
    const sheet = strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);

    expect(sheet).toContain("&lt;b&gt;&amp;&lt;/b&gt;");
    // A cell starting with "=" must be text, never an <f> formula element.
    expect(sheet).toContain("=1+1");
    expect(sheet).not.toContain("<f>");
  });
});

describe("xlsx date cells", () => {
  it("writes a date column as a real date, not a string", async () => {
    const { buildXlsx, excelDateSerial } = await import("@/lib/xlsx");
    const bytes = buildXlsx(["التاريخ", "المبلغ"], [["2026-12-05", "300"]], { columnTypes: ["date", "number"] });
    const xml = strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
    // 2026-12-05 is 46361 days after the 1899-12-30 Excel epoch.
    expect(excelDateSerial("2026-12-05")).toBe(46361);
    expect(xml).toContain("46361");
    expect(xml).not.toContain("2026-12-05");
  });

  it("leaves text that is not a date as text", async () => {
    const { excelDateSerial } = await import("@/lib/xlsx");
    expect(excelDateSerial("")).toBeNull();
    expect(excelDateSerial("بدون تاريخ")).toBeNull();
  });
});

it("keeps a timestamp sortable and writes raw amounts without forced decimals", () => {
  const bytes = buildXlsx(["الوقت", "القيمة"], [["2026-12-05T12:00", "1234.5"]], {
    columnTypes: ["datetime", "number"],
  });
  const files = unzipSync(bytes);
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  expect(sheet).toContain('<c r="A2" s="4"><v>46361.5</v></c>');
  expect(sheet).toContain('<c r="B2"><v>1234.5</v></c>');
});

it("styles the header, filters data but not the last totals row, and preserves blank cell positions", () => {
  // The middle column holds a value only in the totals row, which keeps it in
  // the sheet and still leaves the data cell above it empty.
  const files = unzipSync(buildXlsx(["Name", "Phone", "Amount"], [["A", "", "0"], ["", "", ""], ["Total", "0912", "0"]], { hasTotalsRow: true }));
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const styles = strFromU8(files["xl/styles.xml"]);
  expect(sheet).toContain('<autoFilter ref="A1:C2"/>');
  expect(sheet).toContain('<c r="B2"/>');
  expect(sheet).toContain('<c r="C2"><v>0</v></c>');
  expect(sheet).not.toContain('<row r="4"');
  expect(styles).toContain('<fgColor rgb="FF17476E"/>');
});

it("normalizes Arabic and Persian digits while preserving text identifiers", () => {
  const files = unzipSync(buildXlsx(["المبلغ", "الكود"], [["؜-١٬٢٣٤٫٥٠", "۰١٢٣"]], { columnTypes: ["number", "text"] }));
  const xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
  expect(xml).toContain('<c r="A2"><v>-1234.50</v></c>');
  expect(xml).toContain('<c r="B2" t="inlineStr"><is><t xml:space="preserve">0123</t>');
});

it("drops a column whose every cell is empty and keeps one that has values", () => {
  const files = unzipSync(buildXlsx(
    ["Name", "SKU", "Amount"],
    [["A", "", "10"], ["B", "", ""]],
    { columnTypes: ["text", "text", "number"] },
  ));
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  expect(sheet).toContain('<autoFilter ref="A1:B3"/>');
  expect(sheet).toContain(">Name<");
  expect(sheet).toContain(">Amount<");
  expect(sheet).not.toContain(">SKU<");
  expect(sheet).toContain('<c r="B2"><v>10</v></c>');
});
