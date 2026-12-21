import { describe, expect, it } from "vitest";
import { normalizeCustomerName, similarNameGroups } from "@/lib/customer-name-match";

describe("customer name matching", () => {
  it("folds the article, hamza forms, ى/ي, ة/ه and word order", () => {
    expect(normalizeCustomerName("الشركة الهاشمية")).toBe(normalizeCustomerName("الشركه الهاشميه"));
    expect(normalizeCustomerName("شركة هاشمية")).toBe(normalizeCustomerName("الشركة الهاشمية"));
    expect(normalizeCustomerName("بلو أوشن")).toBe(normalizeCustomerName("بلو اوشن"));
    expect(normalizeCustomerName("مكتبة الجامعة")).toBe(normalizeCustomerName("مكتبه الجامعه"));
    expect(normalizeCustomerName("علاء عطية")).toBe(normalizeCustomerName("علاء عطيه"));
  });

  it("keeps genuinely different names apart", () => {
    expect(normalizeCustomerName("مكتبة المصطفى")).not.toBe(normalizeCustomerName("مكتبة مكة"));
  });

  it("gives one colour per repeated name and none to a unique row", () => {
    const groups = similarNameGroups([
      { id: "a", name: "الشركة الهاشمية" },
      { id: "b", name: "الشركه الهاشميه" },
      { id: "c", name: "عميل مختلف" },
    ]);
    expect(groups.get("a")).toBe(groups.get("b"));
    expect(groups.has("c")).toBe(false);
  });
});
