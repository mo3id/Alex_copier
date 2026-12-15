import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPrintTable, printInvoiceDocument } from "@/lib/print-document";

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

  it("does not attempt to print an invoice error response or follow an auth redirect", async () => {
    const fetcher = vi.fn(async () => new Response('{"error":"not found"}', { status: 404, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(printInvoiceDocument("sale", "id with &", "receipt80", "ar", "طباعة")).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledWith("/api/invoices?type=sale&id=id+with+%26&format=receipt80&lang=ar&dir=rtl", { cache: "no-store", redirect: "error" });
  });
});

it("estimates pages by arithmetic so a large print never renders first", async () => {
  const { estimatePrintPages } = await import("@/lib/print-document");
  expect(estimatePrintPages(0)).toBe(1);
  expect(estimatePrintPages(1)).toBe(1);
  expect(estimatePrintPages(40)).toBe(1);
  expect(estimatePrintPages(41)).toBe(2);
  expect(estimatePrintPages(1667)).toBe(42);
});
