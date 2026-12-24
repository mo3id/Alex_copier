import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { appendRow, removeRowAt } from "@/lib/sales-item-rows";

/**
 * The invoice bug was one of a family: state updated from the render it was
 * drawn in, and lists keyed by position. Both make a second click lose a row and
 * make a delete move the rows under it. This sweep keeps the family out.
 */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

const EDITABLE = [
  "src/app/(dashboard)/sales/page.tsx",
  "src/app/(dashboard)/purchases/page.tsx",
  "src/app/(dashboard)/accounting/manual-entry/page.tsx",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("حالة قديمة ومفاتيح صفوف", () => {
  it("مفيش setState بيقرا قائمة الـstate من الرندر الحالي", () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(process.cwd(), "src"))) {
      if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
      const source = fs.readFileSync(file, "utf8");
      // Only a state pair matters: the setter is flagged when it reads its own
      // state array instead of the updater's argument.
      const pairs = [...source.matchAll(/const \[([a-zA-Z][\w]*),\s*(set[A-Z][\w]*)\]\s*=\s*useState/g)].map((m) => ({
        value: m[1],
        setter: m[2],
      }));
      if (pairs.length === 0) continue;
      source.split("\n").forEach((line, index) => {
        for (const { value, setter } of pairs) {
          const staleAdd = new RegExp(`${setter}\\(\\[\\s*\\.\\.\\.${value}\\s*,`).test(line);
          const staleRemove = new RegExp(`${setter}\\(${value}\\.(filter|slice|concat)\\(`).test(line);
          if (staleAdd || staleRemove) offenders.push(`${file}:${index + 1} ${line.trim().slice(0, 90)}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("السطور القابلة للتعديل ليها معرّف ثابت ومفتاح بيه", () => {
    for (const file of EDITABLE) {
      const source = read(file);
      expect(source, file).toContain("rowId");
      expect(source, file).not.toMatch(/key=\{index\}/);
      expect(source, file).not.toMatch(/key=\{idx\}/);
    }
  });

  it("الإضافة والحذف بيشتغلوا على القائمة الحالية", () => {
    type Row = { rowId: string; name: string };
    const first: Row = { rowId: "a", name: "one" };
    const second: Row = { rowId: "b", name: "two" };
    const third: Row = { rowId: "c", name: "three" };
    // Two adds from the same starting list both land, because each add is a
    // function of the list React holds, not of the render the click came from.
    const afterTwo = appendRow(appendRow([first], second), third);
    expect(afterTwo.map((row) => row.name)).toEqual(["one", "two", "three"]);
    expect(removeRowAt(afterTwo, 1).map((row) => row.name)).toEqual(["one", "three"]);
    expect(removeRowAt(afterTwo, 1)[1].rowId).toBe("c");
  });

  it("الفاتورة والمشتريات بيحسبوا بنفس صيغة السيرفر", () => {
    // The invoice's subtotal is the shared arithmetic, and the server recomputes
    // the total from the lines it receives instead of trusting the screen.
    expect(read("src/app/(dashboard)/sales/page.tsx")).toContain("itemRowsSubtotal(itemRows)");
    expect(read("src/app/api/sales/route.ts")).toContain("const subtotal = items.reduce(");
    // Purchases: one pricing module for the preview and the save.
    expect(read("src/app/(dashboard)/purchases/page.tsx")).toContain("previewPurchaseTotals");
    expect(read("src/app/api/purchases/route.ts")).toContain("computePurchaseTotals");
  });
});
