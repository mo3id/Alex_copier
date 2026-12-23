import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { formatSignedMoneyAr } from "@/lib/format-number";

/**
 * «+0» و«−0» على كروت الأرباح: الصفر مش تغيير، والإشارة السالبة عليه بتقرا
 * كخسارة ما حصلتش. الإشارة للأرقام الحقيقية بس، والوحدة ليها مسافة.
 */
describe("صفر بإشارة", () => {
  it("a zero amount carries no sign and keeps its space", () => {
    expect(formatSignedMoneyAr(0)).toBe("0 ج.م");
    expect(formatSignedMoneyAr(-0)).toBe("0 ج.م");
    expect(formatSignedMoneyAr(0.001)).toBe("0 ج.م");
  });

  it("a real amount keeps its sign", () => {
    expect(formatSignedMoneyAr(1250)).toBe("+1,250 ج.م");
    expect(formatSignedMoneyAr(-1250)).toBe("−1,250 ج.م");
  });

  it("the profit cards use it instead of gluing a sign on", () => {
    const companies = fs.readFileSync(
      path.join(process.cwd(), "src/app/(dashboard)/companies/page.tsx"),
      "utf8",
    );
    expect(companies).toContain("formatSignedMoneyAr(returnsNet)");
    expect(companies).not.toContain('{returnsNet > 0 ? "+" : "−"}');
  });

  it("the opening-balance difference does not print a signed zero", () => {
    const page = fs.readFileSync(
      path.join(process.cwd(), "src/app/(dashboard)/accounts/opening-balances/page.tsx"),
      "utf8",
    );
    expect(page).toContain("Math.abs(value) < 0.005 ? money(0)");
  });
});
