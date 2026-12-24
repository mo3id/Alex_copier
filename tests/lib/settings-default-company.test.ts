import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A settings page opens on a company, not on an error.
 *
 * The inventory settings page and the payroll settings both asked their API
 * before any company was chosen, so the first load logged COMPANY_REQUIRED
 * twice and the page only worked once someone picked a company. Both now ask
 * for the company the reader works in — the first company of the list for a
 * group-level user — so the page is usable the moment it opens and the log is
 * quiet.
 */
describe("settings pages name a company on the first load", () => {
  it("inventory settings asks for the reader's company first", () => {
    const page = readFileSync("src/app/(dashboard)/inventory/settings/page.tsx", "utf8");
    expect(page).toContain("useSessionUser");
    expect(page).toContain("const ownCompany = user?.companyId");
    expect(page).toContain("fetchSettings(ownCompany)");
    // The bare call is what produced the 400 on arrival.
    expect(page).not.toContain("void fetchSettings()\n");
  });

  it("payroll settings never asks without a company", () => {
    const page = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");
    expect(page).not.toContain('fetch("/api/hr/settings")');
    expect(page).toContain("/api/hr/settings?companyId=");
  });
});
