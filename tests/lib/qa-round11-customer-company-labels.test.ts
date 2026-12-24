import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The customers column printed a raw «company1» for a company-scoped manager:
 * the screen looked the id up in the companies list it had loaded, and that
 * reader only loads his own company, so every other company fell back to its id.
 * The names now travel with the row.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/customers/page.tsx"), "utf8");

describe("أسماء الشركات في قائمة العملاء", () => {
  it("الـAPI بيبعت اسم كل شركة مع الصف", () => {
    expect(route).toContain("companyNames:");
    expect(route).toContain("select: { id: true, name: true, nameAr: true }");
    expect(route).toContain("company.nameAr || company.name");
    // Both the table and the export carry it.
    expect(route.match(/companyNames:/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("الشاشة بتقرا الاسم من الصف قبل ما تدور في قائمة الشركات", () => {
    expect(page).toContain("companyNames?: { id: string; name: string }[];");
    expect(page).toContain("const fromRow = (customer.companyNames ?? []).map((company) => company.name);");
    expect(page).toContain("const names = fromRow.length > 0 ? fromRow : ids.map((id) => companyName(id));");
  });

  it("الاسم مش بيرجع لكود الشركة لما تكون مش محمّلة", () => {
    // The row's own names are used first, so the id fallback is never reached
    // for a company the row already names.
    const helper = page.slice(page.indexOf("const customerCompanies = (customer: Customer)"), page.indexOf("const selectCompanyTab"));
    expect(helper.indexOf("companyNames")).toBeLessThan(helper.indexOf("companyName(id)"));
  });
});
