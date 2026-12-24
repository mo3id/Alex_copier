import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { allocateReturnAcrossLines, returnSourceLines } from "@/lib/return-warehouse";

/**
 * A sale of 2 from «مخزن مصطفى رضوان» came back as a unit in the main store: the
 * return put every unit into the company's main warehouse, so the store it left
 * from stayed short and the main one grew a line it never had.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/returns/route.ts"), "utf8");

describe("المرتجع بيرجع لمستودعه", () => {
  it("سطر واحد من مستودع واحد", () => {
    const lines = returnSourceLines(
      [{ id: "i1", productId: "p1", quantity: 2, warehouseId: "wh-mustafa" }],
      "p1",
      new Map(),
    );
    expect(allocateReturnAcrossLines(lines, 1)).toEqual([{ itemId: "i1", warehouseId: "wh-mustafa", quantity: 1 }]);
  });

  it("فاتورة فيها نفس الصنف من مستودعين: كل وحدة ترجع لمستودعها", () => {
    const items = [
      { id: "i1", productId: "p1", quantity: 2, warehouseId: "wh-mustafa" },
      { id: "i2", productId: "p1", quantity: 3, warehouseId: "wh-main" },
    ];
    const lines = returnSourceLines(items, "p1", new Map());
    // Three units come back: two from the store that shipped two, one from the other.
    const plan = allocateReturnAcrossLines(lines, 3);
    expect(plan).toEqual([
      { itemId: "i2", warehouseId: "wh-main", quantity: 3 },
    ]);
    // Two units, and the smaller line is enough on its own.
    expect(allocateReturnAcrossLines(lines, 2)).toEqual([{ itemId: "i2", warehouseId: "wh-main", quantity: 2 }]);
    // Five units: the whole invoice, split by line.
    expect(allocateReturnAcrossLines(lines, 5)).toEqual([
      { itemId: "i2", warehouseId: "wh-main", quantity: 3 },
      { itemId: "i1", warehouseId: "wh-mustafa", quantity: 2 },
    ]);
  });

  it("اللي اترجع قبل كده بيتخصم من السطر بتاعه", () => {
    const items = [
      { id: "i1", productId: "p1", quantity: 2, warehouseId: "wh-mustafa" },
      { id: "i2", productId: "p1", quantity: 2, warehouseId: "wh-main" },
    ];
    const already = new Map([["i1", 2]]);
    const lines = returnSourceLines(items, "p1", already);
    expect(lines).toEqual([{ itemId: "i2", warehouseId: "wh-main", remaining: 2 }]);
    expect(allocateReturnAcrossLines(lines, 1)).toEqual([{ itemId: "i2", warehouseId: "wh-main", quantity: 1 }]);
  });

  it("سطر قديم من غير مستودع بيرجع للمستودع الافتراضي", () => {
    const lines = returnSourceLines([{ id: "i1", productId: "p1", quantity: 1, warehouseId: null }], "p1", new Map());
    const plan = allocateReturnAcrossLines(lines, 1);
    expect(plan).toEqual([{ itemId: "i1", warehouseId: null, quantity: 1 }]);
    // The route fills the gap with the company's main store, and only then.
    expect(route).toContain("warehouseId: allocation.warehouseId ?? warehouse.id,");
  });

  it("المسار الجماعي (items[]) بقى بيقسّم على سطور الفاتورة", () => {
    expect(route).toContain("returnSourceLines(orderItems, item.productId, alreadyReturnedByItem),");
    expect(route).toContain("allocateReturnAcrossLines(");
    expect(route).toContain("const namedLine = item.invoiceItemId");
    expect(route).toContain("salesOrderItemId: type === \"SALE_RETURN\" ? lineItemId : null,");
    expect(route).toContain("purchaseOrderItemId: type === \"PURCHASE_RETURN\" ? lineItemId : null,");
    // The single main warehouse is no longer written on every row.
    expect(route).not.toContain("warehouseId: warehouse.id,\n          },\n        });\n      rows.push(row);");
  });
});
