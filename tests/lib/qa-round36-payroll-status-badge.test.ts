import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * A locked payroll run drew two badges with the same word: the status badge and
 * a second «مقفل» badge under it, so the column read as two states. One badge
 * says both things: «مقفل · مرحّل».
 */
const source = fs.readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/hr/payroll/page.tsx"),
  "utf8",
);

describe("the payroll status column", () => {
  it("prints the status once per row", () => {
    const occurrences = source.match(/payrollStatusLabel\(t, effectivePayrollStatus\(r\)\)/g) ?? [];
    // Two places, and no more: the badge in the status cell, and the same label
    // in the rows the table exports and prints. A third would be the second
    // badge this test exists to prevent.
    expect(occurrences).toHaveLength(2);
  });

  it("says a posted run is locked and posted in the same badge", () => {
    expect(source).toContain("· مرحّل");
    // The old second badge is gone: no standalone LOCKED badge block.
    expect(source).not.toContain('effectivePayrollStatus(r) === "LOCKED" && (\\n                            <span');
  });
});
