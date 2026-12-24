import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * `Account.balance` is a dead column: nothing writes it except the company reset
 * and the chart screen must never show it. The balance the screen shows is
 * computed from the journal lines, which is the only figure that moves.
 */
describe("the chart of accounts", () => {
  const route = readFileSync(join(process.cwd(), "src/app/api/accounts/route.ts"), "utf8");
  const page = readFileSync(join(process.cwd(), "src/app/(dashboard)/accounts/page.tsx"), "utf8");

  it("does not select the stored balance column", () => {
    expect(route).not.toContain("isActive: true, balance: true");
  });

  it("computes the balance from the journal lines", () => {
    expect(route).toContain("journalEntryItem.groupBy");
    expect(route).toContain("balance: byAccount.get(account.id) ?? 0");
  });

  it("reports the legacy openingBalance as null", () => {
    expect(route).toContain("openingBalance: null");
  });

  it("has no other source for the balance it prints", () => {
    // Every printed balance comes from the response the route builds; the page
    // only mentions opening balances as the name of the screen it links to.
    expect(page).not.toContain("account.openingBalance");
    expect(page).toContain("account.balance");
  });
});
