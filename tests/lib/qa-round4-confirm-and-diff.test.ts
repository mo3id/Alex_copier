import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { describeAuditRow } from "@/lib/audit-readability";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("١) إيقاف حساب في دليل الحسابات بيسأل الأول", () => {
  const page = read("src/app/(dashboard)/accounts/page.tsx");

  it("the pause button asks before it posts anything", () => {
    expect(page).toContain("toggleAccountActive");
    expect(page).toContain('t("ui.confirmPausingAccountP1P2"');
    expect(page).toContain('t("ui.confirmActivatingAccountP1P2"');
    // The one-click path from the table row is gone; the patch itself now only
    // runs inside the confirmed toggle.
    expect(page).not.toContain("onClick={() => void patchAccount(account.id, { isActive:");
    expect(page).toContain("onClick={() => void toggleAccountActive(account)}");
  });

  it("says what happens to the account and to its entries", () => {
    expect(page).toContain('t("ui.pausingAnAccountHidesIt")');
    expect(page).toContain('t("ui.activatingAnAccountBringsIt")');
    for (const lang of ["ar", "en"]) {
      const messages = JSON.parse(read(`src/i18n/${lang}.json`)) as { ui: Record<string, string> };
      expect(messages.ui.pausingAnAccountHidesIt, lang).toContain(lang === "ar" ? "قيوده" : "entries");
      expect(messages.ui.activatingAnAccountBringsIt, lang).toBeTruthy();
    }
  });
});

describe("٢) سجل التعديلات بيعرض اللي اتغير بس", () => {
  it("drops a balance that did not move and a timestamp", () => {
    const changes = describeAuditRow({
      action: "UPDATE",
      changedFields: ["name", "balance", "updatedAt", "createdAt"],
      before: { name: "خزينة", balance: 100, updatedAt: "2026-12-23T10:00:00.000Z", createdAt: "2026-12-01T09:00:00.000Z" },
      after: { name: "خزينة رئيسية", balance: 100, updatedAt: "2026-12-23T10:05:00.000Z", createdAt: "2026-12-01T09:00:00.000Z" },
    });
    expect(changes.map((change) => change.field)).toEqual(["name"]);
    expect(changes[0].from).toBe("خزينة");
    expect(changes[0].to).toBe("خزينة رئيسية");
  });

  it("keeps a real change to a number, before and after", () => {
    const changes = describeAuditRow({
      action: "UPDATE",
      changedFields: null,
      before: { amount: 400 },
      after: { amount: 450 },
    });
    expect(changes).toHaveLength(1);
    expect(changes[0].field).toBe("amount");
    expect(changes[0].from).not.toBe(changes[0].to);
  });

  it("lists what a delete removed, from its single snapshot", () => {
    const changes = describeAuditRow({
      action: "DELETE",
      changedFields: null,
      before: { name: "عميل تيست", phone: "0100" },
      after: null,
    });
    expect(changes.map((change) => change.field).sort()).toEqual(["name", "phone"]);
  });

  it("still lists what a create added", () => {
    const changes = describeAuditRow({
      action: "CREATE",
      changedFields: ["name", "code"],
      before: null,
      after: { name: "حساب جديد", code: "9001", createdAt: "2026-12-23T10:00:00.000Z" },
    });
    expect(changes.map((change) => change.field)).toEqual(["name", "code"]);
  });

  it("the printed log prints the same sentences as the screen", () => {
    const page = read("src/app/(dashboard)/audit-log/page.tsx");
    expect(page).toContain("من ${change.from} إلى ${change.to}");
    // The raw stored list is only the fallback for a row with no readable changes.
    expect(page).toContain("Array.isArray(row.changes) && row.changes.length");
  });
});
