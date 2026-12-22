import { describe, it, expect } from "vitest";
import { MIN_PHONE_KEY_LENGTH, phoneDuplicateWarning, phoneKey, phoneOwnerLabel } from "@/lib/phone-duplicate";

describe("phoneKey", () => {
  it("treats every shape of the same Egyptian mobile as one number", () => {
    const key = phoneKey("01000000077");
    expect(key).toBe("1000000077");
    expect(phoneKey("+20 100 000 0077")).toBe(key);
    expect(phoneKey("00201000000077")).toBe(key);
    expect(phoneKey("0100-000-0077")).toBe(key);
    expect(phoneKey("  01000000077 ")).toBe(key);
  });

  it("keeps a short landline comparable", () => {
    expect(phoneKey("034567890")).toBe("34567890");
    expect(phoneKey("+2034567890")).toBe("34567890");
  });

  it("returns nothing for an empty or digitless value", () => {
    expect(phoneKey("")).toBe("");
    expect(phoneKey(null)).toBe("");
    expect(phoneKey(undefined)).toBe("");
    expect(phoneKey("—")).toBe("");
  });

  it("never calls a few digits a match", () => {
    expect(phoneKey("12345").length).toBeLessThan(MIN_PHONE_KEY_LENGTH);
  });
});

describe("phoneDuplicateWarning", () => {
  it("names the owner and keeps the save open", () => {
    const warning = phoneDuplicateWarning("01000000077", [
      { kind: "customer", id: "c1", name: "أحمد سعيد" },
      { kind: "supplier", id: "s1", name: "شركة النور" },
    ]);
    expect(warning.title).toBe("رقم التليفون مسجل بالفعل");
    expect(warning.message).toContain("01000000077");
    expect(warning.message).toContain("أحمد سعيد");
    expect(warning.message).toContain("شركة النور");
    // A warning, not a wall: the message says the save can go through.
    expect(warning.message).toContain("مش بنمنع الحفظ");
    expect(warning.confirmLabel).toBe("متابعة والحفظ");
  });

  it("labels each owner by kind", () => {
    expect(phoneOwnerLabel({ kind: "customer", id: "1", name: "منى" })).toBe("العميل «منى»");
    expect(phoneOwnerLabel({ kind: "supplier", id: "2", name: "المورد الأول" })).toBe("المورد «المورد الأول»");
  });
});
