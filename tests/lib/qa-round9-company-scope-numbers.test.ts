import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { balanceInCompany } from "@/lib/customer-scope-money";

/**
 * A company manager opened العملاء and read «العملاء (7) · إجمالي المتبقي 44,450 ·
 * عليهم فلوس 6» over a table that said «لا توجد بيانات»: the rows had been
 * filtered to his company after the query, while the count and the sums were
 * taken from the unfiltered list — another company's figures over his empty
 * table. Every number in the response now answers for the same rows, and the
 * money is his own company's.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/route.ts"), "utf8");

describe("نطاق الأرقام في قائمة العملاء", () => {
  it("no longer hides rows after the query", () => {
    expect(route).not.toContain("visibleItems");
  });

  it("sums the cards from the reader's company ledger", () => {
    expect(route).toContain("const moneyScope = scopeCompanyId");
    expect(route).toContain("prisma.customerLedger.aggregate({ where: moneyScope, _sum: { balance: true } })");
    expect(route).toContain("prisma.customerLedger.count({ where: { ...moneyScope, balance: { gt: 0 } } })");
    expect(route).toContain("prisma.customerLedger.aggregate({\n              where: { ...moneyScope, balance: { lt: 0 } },");
    // A group-level reader keeps the group figure.
    expect(route).toContain("prisma.customer.aggregate({ where: listWhere, _sum: { remainingDebt: true } })");
  });

  it("gives each row the reader's own company balance and withholds the group totals", () => {
    expect(route).toContain("withCompanies.remainingDebt = balanceInCompany(_l, scopeCompanyId);");
    expect(route).toContain("delete withCompanies.totalDebt;");
    expect(route).toContain("delete withCompanies.creditLimit;");
    expect(route).toContain("row.remainingDebt = balanceInCompany(ledgers, scopeCompanyId);");
  });

  it("reads a balance from the company's own ledger row only", () => {
    const ledgers = [
      { companyId: "company1", balance: 44_450 },
      { companyId: "company2", balance: -250 },
    ];
    expect(balanceInCompany(ledgers, "company2")).toBe(-250);
    expect(balanceInCompany(ledgers, "company1")).toBe(44_450);
    // A company the customer has never dealt with owes nothing, and must not
    // inherit another company's figure.
    expect(balanceInCompany(ledgers, "company3")).toBe(0);
    expect(balanceInCompany([], "company1")).toBe(0);
    expect(balanceInCompany(null, "company1")).toBe(0);
    expect(balanceInCompany([{ companyId: null, balance: 900 }], "company1")).toBe(0);
  });
});
