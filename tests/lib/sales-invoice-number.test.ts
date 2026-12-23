import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { displayOrderReference, salesOrderReference } from "@/lib/order-reference";

const src = (rel: string) => readFileSync(path.resolve(__dirname, "../../src", rel), "utf8");

describe("sales invoices carry a sequential number", () => {
  it("shows the invoice number when the row has one", () => {
    expect(salesOrderReference({ id: "cmxwawqrn000s08i9gy4os9x8", invoiceNumber: "SO-2026-000001" })).toBe(
      "SO-2026-000001",
    );
  });

  it("keeps the id-derived reference for invoices created before numbering", () => {
    expect(salesOrderReference({ id: "cmxwawqrn000s08i9gy4os9x8", invoiceNumber: null })).toBe(
      displayOrderReference("cmxwawqrn000s08i9gy4os9x8", "SO"),
    );
  });

  it("allocates the number from the shared document sequence with an SO prefix", () => {
    const documentNumber = src("lib/document-number.ts");
    expect(documentNumber).toMatch(/SALE: "SO"/);
    expect(documentNumber).toContain('"SALE"');
  });

  it("writes the number on the order it creates", () => {
    const route = src("app/api/sales/route.ts");
    expect(route).toMatch(/nextDocumentNumber\(tx as never, "SALE", new Date\(raw\.orderDate\)\)/);
    // The order carries the number it just took, and the company it belongs to.
    // A conditional spread (the client request id) may sit between them.
    expect(route).toMatch(/invoiceNumber,[\s\S]{0,200}?companyId,/);
  });
});

describe("a cash sale says which treasury took the money", () => {
  const page = src("app/(dashboard)/sales/page.tsx");
  it("keeps a treasury on the invoice form", () => {
    expect(page).toMatch(/treasuryId: ""/);
    expect(page).toMatch(/setForm\(\{ \.\.\.form, treasuryId: e\.target\.value \}\)/);
  });
  it("defaults to the company's own default treasury", () => {
    expect(page).toMatch(/usable\.find\(\(tr\) => tr\.isDefault\)/);
    expect(page).toMatch(/tr\.companyId === form\.companyId \|\| tr\.companyId === null/);
  });
  it("refuses to save cash without a treasury", () => {
    expect(page).toMatch(/cashComingIn && !form\.treasuryId/);
  });
});
