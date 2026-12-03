import { describe, expect, it } from "vitest";
import { hasProductNameConflict } from "@/lib/product-name-conflict";

describe("hasProductNameConflict", () => {
  const products = [
    { id: "p1", companyId: "a", name: "Toner 307" },
    { id: "p2", companyId: "b", name: "Toner 307" },
  ];

  it("detects same-company duplicate names without case sensitivity", () => {
    expect(hasProductNameConflict(products, { name: " toner 307 ", companyId: "a" })).toBe(true);
    expect(hasProductNameConflict(products, { name: "Toner 307", companyId: "a", editingId: "p1" })).toBe(false);
    expect(hasProductNameConflict(products, { name: "Toner 307", companyId: "c" })).toBe(false);
  });
});
