import { describe, expect, it } from "vitest";
import { dedupeJobTitles, summarizeDepartmentEmployeeCounts } from "@/lib/hr-department-summary";

describe("HR department summaries", () => {
  it("counts employees with no department so the total reconciles", () => {
    expect(summarizeDepartmentEmployeeCounts([10, 5], 2)).toEqual({ assigned: 15, unassigned: 2, total: 17 });
  });

  it("keeps one row for repeated job title names", () => {
    const titles = [
      { id: "jt1", title: "Technician", code: "TECH", _count: { Employees: 3 } },
      { id: "jt2", title: " technician ", code: "TECH-2", _count: { Employees: 4 } },
      { id: "jt3", title: "Accountant", code: "ACC", _count: { Employees: 1 } },
    ];
    const result = dedupeJobTitles(titles);
    expect(result.map((title) => title.id)).toEqual(["jt1", "jt3"]);
    expect(result[0]._count?.Employees).toBe(7);
  });
});
