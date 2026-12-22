import { describe, it, expect } from "vitest";
import {
  NEGATIVE_STOCK_PREFIX,
  isNegativeStockError,
  negativeStockErrorText,
  negativeStockMessage,
} from "@/lib/negative-stock";

describe("negativeStockMessage", () => {
  const message = negativeStockMessage({
    action: "إلغاء المرتجع",
    document: "RET-2026-000008",
    productName: "تيست 21/12 صنف",
    quantity: 2,
    available: -3,
    warehouseName: "المخزن الرئيسي",
  });

  it("names the document, the item, the needed quantity and the balance", () => {
    expect(message).toContain("إلغاء المرتجع RET-2026-000008");
    expect(message).toContain("تيست 21/12 صنف");
    expect(message).toContain("محتاج يخرج منه 2");
    expect(message).toContain("والرصيد الحالي -3");
    expect(message).toContain("المخزن الرئيسي");
  });

  it("says how much is missing and how to fix it", () => {
    expect(message).toContain("ناقص 5");
    expect(message).toContain("تسوية مخزون");
    expect(message).toContain("إذن استلام");
  });

  it("keeps the numbers Latin", () => {
    expect(message).not.toMatch(/[٠-٩]/);
  });

  it("works without a document number or a warehouse name", () => {
    const plain = negativeStockMessage({
      action: "حذف المرتجع",
      productName: "ورق A4",
      quantity: 1,
      available: 0,
    });
    expect(plain).toContain("حذف المرتجع:");
    expect(plain).toContain("المستودع");
    expect(plain).toContain("ناقص 1");
  });
});

describe("negative stock error transport", () => {
  it("round-trips the sentence through the error prefix", () => {
    const error = new Error(NEGATIVE_STOCK_PREFIX + "رسالة");
    expect(isNegativeStockError(error)).toBe(true);
    expect(negativeStockErrorText(error)).toBe("رسالة");
  });

  it("does not claim the plain legacy error", () => {
    expect(isNegativeStockError(new Error("INSUFFICIENT_STOCK"))).toBe(false);
    expect(isNegativeStockError("INSUFFICIENT_STOCK")).toBe(false);
  });
});
