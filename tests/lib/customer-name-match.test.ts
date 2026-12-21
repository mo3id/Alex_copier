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

  it("colours a two-word name that sits inside a longer one", () => {
    const groups = similarNameGroups([
      { id: "a", name: "مكتبة المصطفى" },
      { id: "b", name: "مكتبة المصطفى الشرقاوى سابقا" },
      { id: "c", name: "عميل مختلف تماما" },
    ]);
    expect(groups.get("a")).toBe(groups.get("b"));
    expect(groups.has("c")).toBe(false);
  });

  it("never colours on a single word", () => {
    const groups = similarNameGroups([
      { id: "a", name: "مكتبة النور" },
      { id: "b", name: "مكتبة السلام" },
    ]);
    expect(groups.size).toBe(0);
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
