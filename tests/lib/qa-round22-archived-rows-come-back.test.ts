import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * An archived row must stay reachable.
 *
 * Deleting a customer that still carries invoices archives him (isActive
 * false) instead of refusing. After that he left every list with no way back:
 * no filter showed him, no button restored him, and the only delete available
 * was the one that had just archived him. Every list that can archive now has a
 * switch that shows the archived rows and an action that brings them back.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("the lists can show their archived rows", () => {
  const lists: Array<[string, string]> = [
    ["customers", "src/app/api/customers/route.ts"],
    ["suppliers", "src/app/api/suppliers/route.ts"],
    ["products", "src/app/api/products/route.ts"],
    ["users", "src/app/api/users/route.ts"],
  ];

  for (const [name, file] of lists) {
    it(`${name}: reads the archived switch`, () => {
      const source = read(file);
      expect(source).toContain('get("archived")');
      // Both halves: the archived rows are asked for, and the living ones are
      // the default. The users list writes the clause onto its where object.
      expect(source).toMatch(/isActive(: |\] = )(false|true)/);
    });
  }

  it("employees have no archive state to come back from", () => {
    // The employee list archives nothing: a delete removes the row and is
    // refused when something still points at it. Their switch is the employment
    // status, which the list already filters on.
    const source = read("src/app/api/hr/employees/[id]/route.ts");
    expect(source).toContain("tx.employee.delete");
    expect(source).not.toContain("isActive: false");
  });
});

describe("a restore is one edit", () => {
  it("customers accept isActive on the same PUT that edits the row", () => {
    expect(read("src/app/api/customers/[id]/route.ts")).toContain('if ("isActive" in body) updateData.isActive = body.isActive === true;');
  });

  it("suppliers accept it too", () => {
    expect(read("src/app/api/suppliers/[id]/route.ts")).toContain("if (body.isActive !== undefined) data.isActive = body.isActive === true;");
  });

  it("products and users already did", () => {
    expect(read("src/app/api/products/[id]/route.ts")).toContain('if ("isActive" in body) data.isActive = body.isActive === true;');
    expect(read("src/app/api/users/[id]/route.ts")).toContain('"isActive"');
  });
});

describe("the customers screen offers the way back", () => {
  const page = read("src/app/(dashboard)/customers/page.tsx");

  it("has the archived switch and sends it", () => {
    expect(page).toContain("archivedFilter");
    expect(page).toContain('params.set("archived", archivedFilter)');
  });

  it("the suppliers screen has the same switch and restore", () => {
    const suppliers = read("src/app/(dashboard)/suppliers/page.tsx");
    expect(suppliers).toContain("archivedFilter");
    expect(suppliers).toContain('query.set("archived", archivedFilter)');
    expect(suppliers).toContain("restoreSupplier");
  });

  it("restores an archived row from the row itself", () => {
    expect(page).toContain("restoreCustomer");
    expect(page).toContain('body: JSON.stringify({ isActive: true })');
    expect(page).toContain('t("ui.restore")');
  });

  it("marks the archived row so it is never mistaken for a live one", () => {
    expect(page).toContain('t("ui.archivedBadge")');
  });

  it("offers restore and a permanent delete on an archived row", () => {
    expect(page).toContain("customer.isActive === false ?");
    expect(page).toContain('t("ui.deletePermanently")');
  });

  it("the permanent delete on an archived row explains what still holds it", () => {
    const route = read("src/app/api/customers/[id]/route.ts");
    expect(route).toContain('code: "CUSTOMER_ARCHIVED_HAS_LINKS"');
    expect(route).toContain("مش ممكن يتمسح نهائيًا");
    const supplier = read("src/app/api/suppliers/[id]/route.ts");
    expect(supplier).toContain('code: "SUPPLIER_ARCHIVED_HAS_LINKS"');
  });
});
