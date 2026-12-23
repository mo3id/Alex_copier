import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPrintTable, printColumnKinds, printColumnWidths, printInvoiceDocument } from "@/lib/print-document";

afterEach(() => vi.unstubAllGlobals());

describe("print documents", () => {
  it("escapes report data and repeats header rows on A4 paper", () => {
    const html = buildPrintTable("أرصدة > المخزون", ["الصنف", "الرصيد"], [["<label>قطعة</label>", "0"]], "ar");
    expect(html).toContain('lang="ar" dir="rtl"');
    expect(html).toContain("size: A4 portrait");
    expect(html).toContain("table-header-group");
    expect(html).toContain("&lt;label&gt;قطعة&lt;/label&gt;");
    expect(html).toContain('<td dir="auto" class="n">0</td>');
    expect(html).not.toContain("<label>قطعة</label>");
  });


  it("gives the name column the paper and keeps figures on one line", () => {
    const headers = ["اسم المنتج", "الشركة", "سعر الشراء", "الكمية"];
    const rows = [
      ["يونت درام كيوسيرا 60 أبيض", "شركة جملة قطع غيار", "1,000", "0"],
      ["بند هوبر 2060", "شركة جملة قطع غيار", "1,000", "0"],
    ];
    const widths = printColumnWidths(headers, rows);
    expect(widths).toHaveLength(4);
    // Measured from the content: the long product name asks for far more room
    // than the figure next to it.
    expect(widths[0]).toBeGreaterThan(widths[2]);
    expect(widths[2]).toBeLessThanOrEqual(16);
    const kinds = printColumnKinds(headers, rows);
    expect(kinds.numeric).toEqual([false, false, true, true]);

    const html = buildPrintTable("المنتجات", headers, rows, "ar");
    // Four columns still fit the upright page.
    expect(html).toContain("size: A4 portrait");
    expect(html).toContain("<colgroup>");
    expect(html).toContain("table-layout: auto");
    expect(html).toMatch(/<col style="width:\d+ch">/);
    // A long name wraps on paper; an ellipsis left the reader without the name.
    expect(html).toContain("td.cut { white-space: normal");
    expect(html).not.toContain("text-overflow: ellipsis");

    // From five columns on the sheet needs the wide side of the page.
    const wide = buildPrintTable(
      "المنتجات",
      ["اسم المنتج", "الشركة", "النوع", "سعر الشراء", "الكمية"],
      [["يونت درام كيوسيرا 60 أبيض", "شركة جملة قطع غيار", "قطعة غيار", "1,000", "0"]],
      "ar",
    );
    expect(wide).toContain("size: A4 landscape");
  });

  it("moves a column that never changes into the header block instead of printing it on every row", () => {
    const headers = ["الصنف", "الشركة", "الكمية", "السعر", "المخزن"];
    const rows = [
      ["قطعة أ", "شركة القطاعي", "2", "100", "المخزن الرئيسي"],
      ["قطعة ب", "شركة القطاعي", "5", "250", "المخزن الرئيسي"],
    ];
    const html = buildPrintTable("المخزون", headers, rows, "ar");
    expect(html).toContain('<th scope="col">الصنف</th>');
    expect(html).not.toContain('<th scope="col">الشركة</th>');
    expect(html).not.toContain('<th scope="col">المخزن</th>');
    // The value is still on the sheet, once, above the table.
    expect(html).toContain("شركة القطاعي");
    expect(html).toContain("المخزن الرئيسي");
  });

  it("does not attempt to print an invoice error response or follow an auth redirect", async () => {
    const fetcher = vi.fn(async () => new Response('{"error":"not found"}', { status: 404, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(printInvoiceDocument("sale", "id with &", "receipt80", "ar", "طباعة")).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledWith("/api/invoices?type=sale&id=id+with+%26&format=receipt80&lang=ar&dir=rtl", { cache: "no-store", redirect: "error" });
  });
});

it("estimates pages by arithmetic so a large print never renders first", async () => {
  const { estimatePrintPages } = await import("@/lib/print-document");
  // The page size is the one a real A4 print holds (18 rows), so the count the
  // screen warns about matches the pages that come out of the printer.
  expect(estimatePrintPages(0)).toBe(1);
  expect(estimatePrintPages(1)).toBe(1);
  expect(estimatePrintPages(18)).toBe(1);
  expect(estimatePrintPages(19)).toBe(2);
  expect(estimatePrintPages(407)).toBe(23);
});
