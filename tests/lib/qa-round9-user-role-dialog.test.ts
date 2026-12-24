import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { roleValueOf, CUSTOM_ROLE_PREFIX } from "@/lib/user-role-value";

/**
 * The user dialog opened on «المدير العام» for an accountant and for a company
 * manager. Every row carries a mirrored Role row, so `roleRef.id` was read as a
 * custom role: the select held `role:<id>`, no option matched it, and the
 * browser painted the first option. A built-in role is named by its key.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/settings/page.tsx"), "utf8");

describe("قيمة الدور في حوار المستخدم", () => {
  it("names a built-in role by its key, not by its mirrored id", () => {
    for (const role of ["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT", "ENGINEER", "SALES_EMPLOYEE"]) {
      expect(roleValueOf({ role, roleRef: { id: "cmuigiwsv00bm3ctocqpu9r8m", key: role } }), role).toBe(role);
    }
  });

  it("names a role invented on the roles screen by its id", () => {
    expect(roleValueOf({ role: "EMPLOYEE", roleRef: { id: "role_abc", key: "CUSTOM_AUDITOR" } })).toBe(
      `${CUSTOM_ROLE_PREFIX}role_abc`,
    );
    expect(roleValueOf({ role: "EMPLOYEE", roleRef: { id: "role_abc", key: null } })).toBe(
      `${CUSTOM_ROLE_PREFIX}role_abc`,
    );
  });

  it("falls back to the enum role when there is no mirrored row", () => {
    expect(roleValueOf({ role: "SALES_EMPLOYEE" })).toBe("SALES_EMPLOYEE");
    expect(roleValueOf({ role: "SALES_EMPLOYEE", roleRef: null })).toBe("SALES_EMPLOYEE");
  });

  it("is what the screen uses, both when it opens and when it saves", () => {
    expect(page).toContain('import { CUSTOM_ROLE_PREFIX, roleValueOf } from "@/lib/user-role-value";');
    expect(page).toContain("role: roleValueOf(user),");
    expect(page).toContain("const currentRoleValue = editingUser ? roleValueOf(editingUser) : null;");
    // The old reading of any roleRef as a custom role is gone.
    expect(page).not.toContain("role: user.roleRef?.id ?");
  });
});
