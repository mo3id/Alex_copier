import { describe, expect, it } from "vitest";

import {
  actionLabel,
  describeAuditRow,
  entityLabel,
  fieldLabel,
  formatAuditValue,
  isSensitiveField,
  screenLabel,
} from "@/lib/audit-readability";

/**
 * The change log printed the database's own words to an accountant: «role»,
 * «role Id», «password Hash», «token Version», «LOGIN_SUCCESS»,
 * «COMPANY_MANAGER», «login». These are the rows the log really holds.
 */
const latin = /[A-Za-z]/;

describe("سجل التغييرات بالعربي", () => {
  it("أسماء الحقول اللي بتتكتب فعلًا", () => {
    expect(fieldLabel("role", "ar")).toBe("الدور");
    expect(fieldLabel("roleId", "ar")).toBe("الدور");
    expect(fieldLabel("phone", "ar")).toBe("التليفون");
    expect(fieldLabel("isActive", "ar")).toBe("نشط");
    expect(fieldLabel("name", "ar")).toBe("الاسم");
  });

  it("قيم الأدوار والأنواع", () => {
    expect(formatAuditValue("role", "COMPANY_MANAGER", { locale: "ar" })).toBe("مدير شركة");
    expect(formatAuditValue("role", "ACCOUNTANT", { locale: "ar" })).toBe("محاسب");
    expect(formatAuditValue("role", "GENERAL_MANAGER", { locale: "ar" })).toBe("المدير العام");
    expect(actionLabel("LOGIN_SUCCESS", "ar")).toBe("تسجيل دخول ناجح");
    expect(actionLabel("LOGOUT", "ar")).toBe("خرج");
    expect(entityLabel("LOGIN", "ar")).toBe("دخول");
    expect(screenLabel("login", "ar")).toBe("تسجيل الدخول");
  });

  it("كلمات المرور والتوكنات ما بتوصلش للقارئ", () => {
    for (const field of ["passwordHash", "displayPassword", "tokenVersion", "recoveryCode", "apiSecret"]) {
      expect(isSensitiveField(field), field).toBe(true);
    }
    const row = {
      action: "UPDATE",
      before: { name: "حاتم", role: "ACCOUNTANT", passwordHash: "a", tokenVersion: 3, displayPassword: "x" },
      after: { name: "حاتم", role: "COMPANY_MANAGER", passwordHash: "b", tokenVersion: 4, displayPassword: "y" },
    };
    const changes = describeAuditRow(row, { locale: "ar" });
    expect(changes.map((change) => change.field)).toEqual(["role"]);
    expect(changes[0]).toMatchObject({ label: "الدور", from: "محاسب", to: "مدير شركة" });
  });

  it("صف المستخدم الحقيقي ما فيهوش لاتيني خام", () => {
    const row = {
      action: "UPDATE",
      before: {
        id: "cmxej4lq000004kv0wmsxc0qt",
        name: "حاتم",
        role: "ACCOUNTANT",
        phone: "01022764242",
        roleId: "cmuighxtc007l3ctoxyuai1h2",
        isActive: true,
        companyId: "company1",
        createdAt: "2026-12-20T10:00:00.000Z",
        updatedAt: "2026-12-20T10:00:00.000Z",
        passwordHash: "hash1",
        tokenVersion: 1,
        displayPassword: "secret",
      },
      after: {
        id: "cmxej4lq000004kv0wmsxc0qt",
        name: "حاتم",
        role: "COMPANY_MANAGER",
        phone: "01022764242",
        roleId: "cmuigh23q003v3cto8xhnblnf",
        isActive: true,
        companyId: "company2",
        createdAt: "2026-12-20T10:00:00.000Z",
        updatedAt: "2026-12-21T10:00:00.000Z",
        passwordHash: "hash2",
        tokenVersion: 2,
        displayPassword: "secret2",
      },
    };
    const changes = describeAuditRow(row, { locale: "ar" });
    for (const change of changes) {
      expect(latin.test(change.label), `label ${change.label}`).toBe(false);
      expect(latin.test(change.from), `from ${change.from}`).toBe(false);
      expect(latin.test(change.to), `to ${change.to}`).toBe(false);
    }
  });
});
