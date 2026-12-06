import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function leafKeys(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    leafKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

const ar = JSON.parse(readFileSync(resolve(process.cwd(), "src/i18n/ar.json"), "utf8"));
const en = JSON.parse(readFileSync(resolve(process.cwd(), "src/i18n/en.json"), "utf8"));

describe("i18n dictionary parity", () => {
  it("keeps the Arabic and English key sets in sync", () => {
    const arKeys = leafKeys(ar).sort();
    const enKeys = leafKeys(en).sort();
    expect(arKeys.filter((key) => !enKeys.includes(key))).toEqual([]);
    expect(enKeys.filter((key) => !arKeys.includes(key))).toEqual([]);
  });

  it("defines the sales company prompt in both locales and keeps the products title localized", () => {
    expect(ar.sales.selectCompanyFirstShort).toBe("اختر الشركة أولاً");
    expect(en.sales.selectCompanyFirstShort).toBe("Select the company first");
    expect(ar.products.title).toBe("المنتجات وقطع الغيار");
    expect(en.products.title).toBe("Products & Spare Parts");
  });

  it("describes an empty workshop history as the selected week being empty", () => {
    expect(ar.workshopDaily.noDays).toBe("لا توجد أيام في هذا الأسبوع");
    expect(en.workshopDaily.noDays).toBe("No days in this week");
  });

  it("keeps Arabic engineer labels free of mojibake", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/(dashboard)/engineers/page.tsx"), "utf8");
    expect(source).not.toMatch(/[ØÃ]|â€”/);
    expect(source).toContain('t("engineers.accountPhone")');
    expect(source).toContain('"مفصولة بفاصلة"');
  });
});
