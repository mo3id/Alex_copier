import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { renderVoucherHtml } from "@/lib/voucher-print";

const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(relative);
    return entry.name.endsWith(".tsx") || entry.name.endsWith(".ts") ? [relative] : [];
  });

describe("مصطلح المبيعات واحد في كل مكان", () => {
  it("never calls the sales document «طلب بيع»", () => {
    const offenders = [...walk("src/app"), ...walk("src/components"), ...walk("src/lib")]
      .filter((file) => !file.includes("generated"))
      .filter((file) => fs.readFileSync(path.join(process.cwd(), file), "utf8").includes("طلب بيع"));
    expect(offenders).toEqual([]);
  });

  it("the sales screen names it «فاتورة بيع» on save and on delete", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/sales/page.tsx"), "utf8");
    expect(page).toContain('entity: "فاتورة بيع"');
    expect(page.match(/entity: "فاتورة بيع"/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe("الإذن المطبوع: عملة واحدة ونص بهمزات", () => {
  const html = renderVoucherHtml({
    lang: "ar",
    size: "A4",
    direction: "out",
    voucherNumber: "PV-2026-000001",
    date: new Date("2026-12-23"),
    company: { name: "Alex Copier", nameAr: "أليكس كوبير" },
    treasuryName: "الخزينة الرئيسية",
    partyLabel: "المستلم",
    partyName: "أشرف نور",
    amount: 100,
    description: "دفعة",
    status: "posted",
    createdByName: "حاتم",
    reversed: false,
    beneficiaryCompany: null,
  } as never);

  it("prints the Arabic currency label, not EGP", () => {
    expect(html).not.toContain("EGP");
    expect(html).toContain("ج.م");
  });

  it("writes the copy note with its hamzas", () => {
    expect(html).toContain("نسخة من الإذن");
    expect(html).not.toContain("نسخه");
    expect(html).not.toContain("الاذن");
  });
});
