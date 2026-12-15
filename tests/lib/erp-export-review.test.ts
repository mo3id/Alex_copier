import { describe, expect, it } from "vitest";
import { formatEgyptDateTimeISO } from "@/lib/datetime";
import { employeeStatusLabel, leaveStatusLabel } from "@/lib/hr-labels";

const key = (value: string) => value;

describe("export formatting", () => {
  it("uses the same translation keys as the HR badges", () => {
    expect(employeeStatusLabel(key, "ON_LEAVE")).toBe("hr.employees.badgeOnLeave");
    expect(leaveStatusLabel(key, "APPROVED")).toBe("hr.leaves.badgeApproved");
  });

  it("retains Cairo calendar date and minutes at the UTC day boundary", () => {
    expect(formatEgyptDateTimeISO("2026-12-04T22:45:00Z")).toBe("2026-12-05T00:45");
    expect(formatEgyptDateTimeISO("invalid")).toBe("");
  });
});
