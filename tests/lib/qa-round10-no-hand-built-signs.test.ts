import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { formatSignedMoneyAr, signPrefixAr } from "@/lib/format-number";

/**
 * Nine cards on the companies page read «إجمالي الإيرادات +0» and «تكلفة
 * البضاعة المباعة −0»: the sign was typed into the markup next to the number,
 * so a zero came out with a direction it does not have. The sign comes from the
 * value, and a zero takes none.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("الإشارة مش بتتكتب بالإيد", () => {
  it("الصفر مش عليه إشارة", () => {
    expect(signPrefixAr(0)).toBe("");
    expect(signPrefixAr("0")).toBe("");
    expect(signPrefixAr(null)).toBe("");
    expect(signPrefixAr(undefined)).toBe("");
    expect(signPrefixAr(120)).toBe("+");
    expect(signPrefixAr(-120)).toBe("+");
    expect(signPrefixAr(120, "−")).toBe("−");
    expect(formatSignedMoneyAr(0)).not.toMatch(/[+−]/);
    expect(formatSignedMoneyAr(0.001)).not.toMatch(/[+−]/);
    expect(formatSignedMoneyAr(120)).toMatch(/^\+/);
    expect(formatSignedMoneyAr(-120)).toMatch(/^−/);
  });

  it("مفيش ملف بيركّب + أو − قبل رقم في الـmarkup", () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(process.cwd(), "src"))) {
      const source = fs.readFileSync(file, "utf8");
      source.split("\n").forEach((line, index) => {
        // `>+{…}` / `>−{…}`: a sign typed straight before an expression.
        if (/>\s*[+−]\{/.test(line)) offenders.push(`${file}:${index + 1} ${line.trim().slice(0, 90)}`);
        // A sign chosen by a flag instead of by the value.
        if (/\?\s*"[+−]"\s*:\s*"[+−]"/.test(line) && !line.includes("signPrefixAr")) {
          offenders.push(`${file}:${index + 1} ${line.trim().slice(0, 90)}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("صفحة الشركات بتستخدم الدالة في الكروت", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/companies/page.tsx"), "utf8");
    expect(page).toContain("formatSignedMoneyAr(company.totalSales)");
    expect(page).toContain("formatSignedMoneyAr(-(company.costOfGoodsSold ?? 0))");
    expect(page).toContain("formatSignedMoneyAr(-(company.totalExpenses || 0))");
    expect(page).not.toMatch(/>\+{formatNumberAr/);
    expect(page).not.toMatch(/>−{formatNumberAr/);
  });
});
