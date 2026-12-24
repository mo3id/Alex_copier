import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
  appendItemRow,
  itemRowAmount,
  itemRowsSubtotal,
  makeSalesItemRow,
  removeItemRow,
  updateItemRow,
} from "@/lib/sales-item-rows";

/**
 * Two lines were added to a sales invoice, the total showed 800, and then it
 * fell back to 500 and the invoice saved with one line. The add ran against the
 * list of a render that had not happened yet, and the rows were keyed by
 * position. The list is now built by pure functions and every line has its own id.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/sales/page.tsx"), "utf8");

describe("سطور فاتورة البيع", () => {
  it("إضافة سطرين ورا بعض ما بتضيّعش الأول", () => {
    const start = [makeSalesItemRow("newCustomer")];
    const afterTwo = appendItemRow(appendItemRow(start, "newCustomer"), "newCustomer");
    expect(afterTwo).toHaveLength(3);
    expect(new Set(afterTwo.map((row) => row.rowId)).size).toBe(3);
  });

  it("حذف سطر من النص بيسيب الباقي بمعرّفاته", () => {
    const rows = [makeSalesItemRow("newCustomer"), makeSalesItemRow("newCustomer"), makeSalesItemRow("newCustomer")];
    const kept = removeItemRow(rows, 1);
    expect(kept).toHaveLength(2);
    expect(kept[0].rowId).toBe(rows[0].rowId);
    expect(kept[1].rowId).toBe(rows[2].rowId);
  });

  it("تعديل كمية سطر ما بيلمسش السطور التانية", () => {
    const rows = [makeSalesItemRow("newCustomer"), makeSalesItemRow("newCustomer")];
    const edited = updateItemRow(rows, 0, { productId: "p1", quantity: "2", unitPrice: "400" });
    expect(edited[0]).toMatchObject({ quantity: "2", unitPrice: "400" });
    expect(edited[1]).toBe(rows[1]);
  });

  it("الإجمالي = مجموع السطور بعد الإضافة والحذف والتعديل", () => {
    let rows = [makeSalesItemRow("newCustomer")];
    rows = updateItemRow(rows, 0, { productId: "p1", quantity: "2", unitPrice: "400" });
    rows = appendItemRow(rows, "newCustomer");
    rows = updateItemRow(rows, 1, { productId: "p2", quantity: "1", unitPrice: "500" });
    expect(itemRowsSubtotal(rows)).toBe(1300);
    rows = appendItemRow(rows, "newCustomer");
    rows = updateItemRow(rows, 2, { productId: "p3", quantity: "3", unitPrice: "100" });
    expect(itemRowsSubtotal(rows)).toBe(1600);
    // Removing the 500 line leaves 800 + 300.
    rows = removeItemRow(rows, 1);
    expect(itemRowsSubtotal(rows)).toBe(1100);
    // The total the screen shows is the sum of the lines it is about to send.
    expect(itemRowsSubtotal(rows)).toBe(rows.reduce((sum, row) => sum + itemRowAmount(row), 0));
  });

  it("السطر الفاضي ما بيدخلش في الحساب", () => {
    const rows = [makeSalesItemRow("newCustomer")];
    expect(itemRowsSubtotal(rows)).toBe(0);
    expect(itemRowAmount({ ...rows[0], quantity: "0", unitPrice: "400" })).toBe(0);
    expect(itemRowAmount({ ...rows[0], quantity: "2", unitPrice: "400", discount: "100" })).toBe(700);
  });

  it("الصفحة بتستخدم الدوال دي وبتفتح السطور بمعرّفها", () => {
    expect(page).toContain("setItemRows((rows) => {");
    expect(page).toContain("appendItemRow(rows, tier)");
    expect(page).toContain("setItemRows((rows) => removeItemRow(rows, index))");
    expect(page).toContain("key={row.rowId}");
    expect(page).toContain("const subtotal = itemRowsSubtotal(itemRows);");
    expect(page).not.toContain("key={index} data-sales-item-row");
  });
});
