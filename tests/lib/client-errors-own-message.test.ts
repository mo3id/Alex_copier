import { describe, expect, it } from "vitest";
import { toClientError } from "@/lib/client-errors";

describe("toClientError keeps the route's own reason (T7, T14)", () => {
  it("shows the route message for a code the catalogue does not know", () => {
    const info = toClientError({ error: "لا يمكن حذف عميل مرتبط بعقود", code: "CUSTOMER_IN_USE" });
    expect(info?.messageAr).toBe("لا يمكن حذف عميل مرتبط بعقود");
    expect(info?.messageAr).not.toContain("غير متوقع");
  });

  it("still uses the catalogue for known codes", () => {
    const info = toClientError({ code: "INTERNAL_ERROR" });
    expect(info?.messageAr).toContain("غير متوقع");
  });

  it("prefers an explicit messageAr from the server", () => {
    const info = toClientError({ code: "X_UNKNOWN", messageAr: "رسالة" , error: "other" });
    expect(info?.messageAr).toBe("رسالة");
  });
});
