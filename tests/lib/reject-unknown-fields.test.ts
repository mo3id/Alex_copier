import { describe, expect, it } from "vitest";
import { nearestField, rejectUnknownFields } from "@/lib/reject-unknown-fields";

describe("rejectUnknownFields", () => {
  const allowed = ["machineIds", "customerId", "value"];

  it("names an unknown field and suggests the near miss", () => {
    const result = rejectUnknownFields({ customerId: "c1", machineId: ["m1"] }, allowed);
    expect(result?.code).toBe("UNKNOWN_FIELD");
    expect(result?.error).toContain("«machineId»");
    expect(result?.error).toContain("هل تقصد «machineIds»؟");
    expect(result?.fields).toEqual(["machineId"]);
  });

  it("passes a body whose fields are all known", () => {
    expect(rejectUnknownFields({ customerId: "c1", machineIds: ["m1"], value: 1000 }, allowed)).toBeNull();
  });

  it("ignores fields the caller may echo back", () => {
    expect(rejectUnknownFields({ customerId: "c1", id: "x", name: "y" }, allowed, ["id", "name"])).toBeNull();
  });

  it("lists every unknown field", () => {
    const result = rejectUnknownFields({ machineId: "m1", amountPaidd: 5 }, allowed);
    expect(result?.fields).toEqual(["machineId", "amountPaidd"]);
    expect(result?.error).toContain("غير معروفة");
  });

  it("does not invent a suggestion for an unrelated field", () => {
    expect(nearestField("somethingElse", allowed)).toBeNull();
  });
});
