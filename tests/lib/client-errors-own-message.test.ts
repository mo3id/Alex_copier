import { describe, expect, it } from "vitest";
import { toClientError } from "@/lib/client-errors";

describe("toClientError keeps the route's own reason (T7, T14)", () => {
  it("shows the route message for a code no catalogue knows", () => {
    const info = toClientError({ error: "رسالة من الراوت", code: "SOMETHING_NOBODY_CATALOGUED" });
    expect(info?.messageAr).toBe("رسالة من الراوت");
    expect(info?.messageAr).not.toContain("غير متوقع");
  });

  it("uses the ready Arabic for a code that lives in ar.json", () => {
    // CUSTOMER_IN_USE has Arabic in ar.json, so it is a known code and the
    // catalogue's wording is used instead of the raw route text.
    const info = toClientError({ error: "لا يمكن حذف عميل مرتبط بعقود", code: "CUSTOMER_IN_USE" });
    expect(info?.messageAr).not.toBe("لا يمكن حذف عميل مرتبط بعقود");
    expect(info?.messageAr).not.toContain("غير متوقع");
  });

  it("names an uncoded failure by its status instead of calling it unexpected", () => {
    const notFound = toClientError({ error: "العميل غير موجود" }, undefined, 404);
    expect(notFound?.code).toBe("NOT_FOUND");
    const forbidden = toClientError({}, undefined, 403);
    expect(forbidden?.code).toBe("FORBIDDEN");
    expect(forbidden?.messageAr).toContain("صلاحية");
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
