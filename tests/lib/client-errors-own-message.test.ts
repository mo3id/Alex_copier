import { describe, expect, it } from "vitest";
import { toClientError } from "@/lib/client-errors";

describe("toClientError keeps the route's own reason (T7, T14)", () => {
  it("shows the route message for a code no catalogue knows", () => {
    const info = toClientError({ error: "رسالة من الراوت", code: "SOMETHING_NOBODY_CATALOGUED" });
    expect(info?.messageAr).toBe("رسالة من الراوت");
    expect(info?.messageAr).not.toContain("غير متوقع");
  });

  it("shows the route's own sentence even for a code that lives in ar.json", () => {
    // The catalogue line for CUSTOMER_IN_USE is generic. When the route sends
    // the sentence that names what is attached and how to clear it, that
    // sentence is what the user reads; the catalogue is only the fallback.
    const info = toClientError({
      error: "لا يمكن حذف العميل لأنه مرتبط بـ: عقود 2، فواتير مبيعات 5. احذف هذه السجلات أولاً.",
      code: "CUSTOMER_IN_USE",
    });
    expect(info?.messageAr).toBe(
      "لا يمكن حذف العميل لأنه مرتبط بـ: عقود 2، فواتير مبيعات 5. احذف هذه السجلات أولاً.",
    );
    expect(info?.messageAr).not.toContain("غير متوقع");
  });

  it("falls back to the catalogue when the route sent no sentence", () => {
    const info = toClientError({ code: "CUSTOMER_IN_USE" });
    expect(info?.messageAr).toContain("عميل");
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
