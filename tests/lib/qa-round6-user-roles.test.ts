import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Two things kept the accountant from managing accounts: the role list in the
 * user dialog left out the two manager roles the server would have accepted
 * from him, and a dialog opened on a user whose role was not in that list
 * painted the first option («محاسب») while the form still held the real role.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/settings/page.tsx"), "utf8");
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("قائمة الأدوار في حوار المستخدم", () => {
  it("offers the manager roles to whoever the server lets assign them", () => {
    expect(page).toContain("isGroupLevelAdminRole(meRole)");
    expect(page).toContain("const assignableRoles = canAssignManagerRoles");
    expect(page).not.toContain("const assignableRoles = isGeneralManager");
  });

  it("always shows the role the user actually has", () => {
    expect(page).toContain("const roleChoices =");
    expect(page).toContain("[...assignableRoles, form.role]");
    expect(page).toContain("roleChoices.map((role) =>");
  });

  it("marks a role this viewer may not hand out", () => {
    expect(page).toContain('t("settings.roleNeedsGeneralManager")');
    for (const lang of ["ar", "en"]) {
      const messages = JSON.parse(read(`src/i18n/${lang}.json`)) as { settings: Record<string, string> };
      expect(messages.settings.roleNeedsGeneralManager, lang).toBeTruthy();
    }
  });
});

describe("حفظ المستخدم", () => {
  it("does not re-send a role that did not change", () => {
    expect(page).toContain("const roleChanged = !isEdit || form.role !== currentRoleValue;");
    expect(page).toContain("...(roleChanged");
  });

  it("compares against the user's stored role, custom roles included", () => {
    // The value now comes from roleValueOf: a built-in role is its key, a role
    // invented on the roles screen is `role:<id>`. Reading any roleRef as a
    // custom role is what made the dialog open on «المدير العام» for everyone.
    expect(page).toContain("const currentRoleValue = editingUser ? roleValueOf(editingUser) : null;");
  });
});
