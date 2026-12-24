import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { returnSourceLines, allocateReturnAcrossLines } from "@/lib/return-warehouse";

/**
 * One invoice, one product, two stores.
 *
 * The return screen merged the invoice lines of a product into one row with no
 * warehouse, so returning one unit from each line sent both to the main store:
 * one unit went to the wrong place and the other was lost. The screen now lists
 * invoice LINES with their store, and each quantity goes back to its own line.
 * Reversing an approval also says what it moves, and a reversed return stops
 * counting as "already returned".
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const salesList = read("src/app/api/returns/sales-orders/route.ts");
const purchaseList = read("src/app/api/returns/purchase-orders/route.ts");
const post = read("src/lib/returns-create.ts");
const page = read("src/app/(dashboard)/returns/page.tsx");

describe("the invoice line decides the store", () => {
  const lines = [
    { id: "l1", warehouseId: "wh-main", productId: "p1", quantity: 3 },
    { id: "l2", warehouseId: "wh-mostafa", productId: "p1", quantity: 4 },
  ];

  it("keeps two lines of one product apart", () => {
    const sources = returnSourceLines(lines, "p1", new Map());
    expect(sources.map((s) => s.warehouseId)).toEqual(["wh-main", "wh-mostafa"]);
  });

  it("fills the largest remaining line first, in that line's store", () => {
    const allocation = allocateReturnAcrossLines(returnSourceLines(lines, "p1", new Map()), 5);
    expect(allocation).toEqual([
      { itemId: "l2", warehouseId: "wh-mostafa", quantity: 4 },
      { itemId: "l1", warehouseId: "wh-main", quantity: 1 },
    ]);
  });

  it("a quantity spread over both lines keeps each part in its own store", () => {
    const allocation = allocateReturnAcrossLines(returnSourceLines(lines, "p1", new Map()), 6);
    expect(allocation.map((row) => `${row.warehouseId}:${row.quantity}`).sort()).toEqual([
      "wh-main:2",
      "wh-mostafa:4",
    ]);
  });

  it("the list routes carry the line's warehouse and hide nothing", () => {
    for (const route of [salesList, purchaseList]) {
      expect(route).toContain("warehouseId: (item as { warehouseId?: string | null }).warehouseId ?? null");
      expect(route).toContain("warehouseName:");
      expect(route).toContain("warehouse: { select: { name: true } }");
    }
  });

  it("the create route honours the line the screen named", () => {
    expect(post).toContain("const namedLine = item.invoiceItemId");
    expect(post).toContain("? [{ itemId: namedLine.id, warehouseId: namedLine.warehouseId ?? null, quantity: item.quantity }]");
  });

  it("the screen lists lines, not products, and shows the store", () => {
    expect(page).toContain("const invoiceItemFor = (invoiceItemId: string)");
    expect(page).toContain("value: item.id,");
    expect(page).toContain('t("ui.warehouse")');
    expect(page).toContain("salesOrderItemId: line.invoiceItemId");
    expect(page).toContain("purchaseOrderItemId: line.invoiceItemId");
  });
});

describe("a reversed return is available again", () => {
  it("the lists stop counting rejected and reversed returns", () => {
    for (const route of [salesList, purchaseList]) {
      expect(route).toContain('where: { status: { notIn: ["REJECTED", "REVERSED"] } }');
      expect(route).not.toContain('where: { status: { not: "REJECTED" } }');
    }
  });
});

describe("reversing says what it moves", () => {
  it("builds the message from the record, with numbers", () => {
    expect(page).toContain("reverseWarningFor");
    expect(page).toContain('t("ui.reverseLineStock"');
    expect(page).toContain('t("ui.reverseLineDebt"');
    expect(page).toContain("record ? reverseWarningFor(record)");
  });

  it("the words carry the quantity, the item, the store and the money", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    expect(ar.ui.reverseLineStock).toContain("{p1}");
    expect(ar.ui.reverseLineStock).toContain("{p2}");
    expect(ar.ui.reverseLineStock).toContain("{p3}");
    expect(ar.ui.reverseLineCashOut).toContain("{p1}");
    expect(ar.ui.reverseLineDebt).toContain("{p1}");
    expect(ar.ui.reverseLineDebt).toContain("{p2}");
  });
});

describe("a line with no store of its own names the real main store", () => {
  it("the list route fills the company's main warehouse instead of leaving it blank", () => {
    for (const route of [salesList, purchaseList]) {
      expect(route).toContain("isMain: true");
      expect(route).toContain("?? mainWarehouse?.name ?? null");
    }
  });

  it("the screen says «المستودع الرئيسي», not a note about old rows", () => {
    expect(page).toContain('t("ui.mainWarehouse")');
    expect(page).not.toContain("mainWarehouseFallback");
    const ar = JSON.parse(read("src/i18n/ar.json"));
    expect(ar.ui.mainWarehouse).toBe("المستودع الرئيسي");
  });
});

describe("the form names the store the chosen line came from", () => {
  it("the warehouse line reads the selected invoice line, not the product", () => {
    expect(page).toContain('const invoiceItem = invoiceItemFor(line.invoiceItemId ?? "");');
    // Looking it up by product showed the main store (or the first line) while
    // the units went to the line's own store: the screen said one thing and the
    // posting did another.
    expect(page).not.toContain("invoiceItemFor(line.productId)");
  });

  it("nothing chosen yet shows a dash, not «المستودع الرئيسي»", () => {
    expect(page).toContain('invoiceItem?.warehouseName ?? (line.invoiceItemId ? t("ui.mainWarehouse") : "—")');
  });

  it("the list routes fall back exactly the way the create route does", () => {
    // Create: the sold line's warehouse, else the company's main warehouse.
    // This branch is the single-invoice return, which still lives in the route;
    // the multi-line creation moved to src/lib/returns-create.ts.
    expect(read("src/app/api/returns/route.ts")).toContain(
      "const soldLineWarehouseId = (salesItem as { warehouseId?: string | null }).warehouseId ?? null;",
    );
    // The single-invoice fallback still lives in the route.
    expect(read("src/app/api/returns/route.ts")).toContain("where: { companyId: salesOrder.companyId, isMain: true },");
    for (const route of [salesList, purchaseList]) {
      expect(route).toContain("?? mainWarehouse?.name ?? null");
      expect(route).toContain("isMain: true");
    }
  });
});
