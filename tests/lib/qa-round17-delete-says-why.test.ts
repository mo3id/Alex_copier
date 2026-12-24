import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { deleteFailureResponse, foreignKeyRelation } from "@/lib/api-errors";

/**
 * A delete that does not happen has to say why.
 *
 * The production walk pressed delete on a customer that carried a balance,
 * confirmed the dialog, and nothing happened: no toast, no error, no row gone.
 * These cases pin the two halves of the answer — the server names what is
 * holding the record, and no screen swallows a failure.
 */

const root = path.resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe("the server names what is holding the record", () => {
  it("a foreign key becomes the record type in Arabic", () => {
    const error = Object.assign(new Error("Foreign key constraint failed"), {
      code: "P2003",
      meta: { field_name: "SalesOrder_customerId_fkey" },
    });
    expect(foreignKeyRelation(error)).toBe("أوامر بيع");
  });

  it("the refusal names the relation instead of saying «بيانات أخرى»", async () => {
    const error = Object.assign(new Error("Foreign key constraint failed"), {
      code: "P2003",
      meta: { field_name: "PurchaseOrder_supplierId_fkey" },
    });
    const response = deleteFailureResponse(error);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain("أوامر شراء");
    expect(body.error).not.toContain("بيانات أخرى");
  });

  it("a row that is already gone answers 404 with a sentence", async () => {
    const error = Object.assign(new Error("Record not found"), { code: "P2025" });
    const response = deleteFailureResponse(error);
    expect(response.status).toBe(404);
    expect((await response.json()).error.length).toBeGreaterThan(10);
  });

  it("an unknown fault still says the record is there", async () => {
    const response = deleteFailureResponse(new Error("socket hang up"));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toContain("السجل ما زال موجوداً");
    expect(body.code).toBe("DELETE_FAILED");
  });
});

describe("no delete route swallows its failure", () => {
  const apiFiles = walk(path.join(root, "src/app/api")).filter((file) => file.endsWith("route.ts"));
  const deleteFiles = apiFiles.filter((file) => {
    const source = readFileSync(file, "utf8");
    return /export const DELETE|export async function DELETE/.test(source);
  });

  it("finds the delete routes", () => {
    expect(deleteFiles.length).toBeGreaterThan(30);
  });

  it("every delete route goes through the shared error boundary", () => {
    const missing = deleteFiles.filter((file) => !readFileSync(file, "utf8").includes("withApiErrors"));
    expect(missing).toEqual([]);
  });

  it("the routes that used to answer a bare «تعذر الحذف» now name the reason", () => {
    const files = [
      "src/app/api/customers/[id]/route.ts",
      "src/app/api/suppliers/[id]/route.ts",
      "src/app/api/products/[id]/route.ts",
      "src/app/api/users/[id]/route.ts",
      "src/app/api/hr/employees/[id]/route.ts",
      "src/app/api/warehouses/[id]/route.ts",
    ];
    for (const file of files) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, file).toContain("deleteFailureResponse(error)");
      expect(source, file).not.toContain('code: "DELETE_FAILED" }, { status: 500 }');
    }
  });

  it("every quiet catch says why it is quiet", () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(root, "src"))) {
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const source = readFileSync(file, "utf8");
      // An empty catch is a failure with no words. A comment is the minimum:
      // it tells the next reader the silence was chosen, not forgotten.
      if (/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(source)) offenders.push(path.relative(root, file));
    }
    expect(offenders).toEqual([]);
  });

  it("every screen that deletes reads the answer", () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(root, "src/app"))) {
      if (!/\.tsx$/.test(file)) continue;
      const source = readFileSync(file, "utf8");
      if (!source.includes('method: "DELETE"')) continue;
      if (!/toastError|apiErrorMessage|toast\.error|setDeleteError|setError|setDeleteBlock|setReplacementDeleteError/.test(source)) {
        offenders.push(path.relative(root, file));
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the customer delete finishes or explains itself", () => {
  const source = readFileSync(path.join(root, "src/app/(dashboard)/customers/page.tsx"), "utf8");

  it("asks a second time and sends the confirmation the server wants", () => {
    expect(source).toContain("needsConfirmation");
    expect(source).toContain("confirmBalance=1");
  });

  it("a request that never answers is reported, not left spinning", () => {
    expect(source).toContain("AbortSignal.timeout");
    expect(source).toContain("theServerDidNotAnswerInTime");
  });
});
