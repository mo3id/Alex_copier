import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { nextEmployeeCode } from "@/lib/hr-employee-code";

describe("employee code consistency (Task 16)", () => {
  it("generates EMP-NNN starting at EMP-001 when empty", () => {
    expect(nextEmployeeCode([])).toBe("EMP-001");
  });

  it("increments past the highest numeric suffix across EMP-NNN and legacy codes", () => {
    expect(nextEmployeeCode(["EMP-001", "EMP-002", "EMP-042"])).toBe("EMP-043");
    expect(nextEmployeeCode(["EMP-ADM-001", "EMP-009"])).toBe("EMP-010");
  });

  it("seed-hr.ts uses consistent EMP-NNN codes without department prefixes", () => {
    const seedPath = path.join(process.cwd(), "prisma", "seed-hr.ts");
    const content = fs.readFileSync(seedPath, "utf8");
    const codes = Array.from(content.matchAll(/code:\s*"(EMP-[^"]+)"/g)).map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      expect(code).toMatch(/^EMP-\d{3}$/);
    }
  });
});
