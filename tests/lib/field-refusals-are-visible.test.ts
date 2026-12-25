import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * الرفض لازم يبان.
 *
 * The customers dialog stored the field refusal the route sent back and cleared
 * the general error at the same moment, so «حفظ» looked like a dead button: the
 * name was refused, and nothing on the screen said so. A refusal that is stored
 * and never drawn is the same to the reader as no refusal at all.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.tsx$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const screens = walk("src/app/(dashboard)").map((rel) => ({
  rel,
  text: fs.readFileSync(path.join(process.cwd(), rel), "utf8"),
}));

describe("a field refusal is drawn somewhere", () => {
  it("no screen stores named refusals and clears the message in the same breath", () => {
    const silent: string[] = [];
    for (const { rel, text } of screens) {
      const at = text.indexOf("setFieldErrors(named);");
      if (at < 0) continue;
      const after = text.slice(at, at + 400);
      // Either the message is kept on screen, or it is raised as a toast.
      const keepsMessage = /set(Form)?Error\((?!""\))/.test(after) || /toastError\(/.test(after);
      if (!keepsMessage) silent.push(rel);
    }
    expect(silent).toEqual([]);
  });

  it("the customer and supplier name fields show their own refusal", () => {
    for (const rel of ["src/app/(dashboard)/customers/page.tsx", "src/app/(dashboard)/suppliers/page.tsx"]) {
      const text = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(text, rel).toContain("message={fieldErrors.name}");
      expect(text, rel).toContain('aria-invalid={Boolean(fieldErrors.name)}');
    }
  });
});

describe("a delete that is refused says why, and keeps saying it", () => {
  it("the treasury screen refuses to delete a voucher that carries a payment", () => {
    const route = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/treasury/transactions/[id]/route.ts"),
      "utf8",
    );
    expect(route).toContain("VOUCHER_HAS_PAYMENT");
    expect(route).toContain("customerPaymentId");
    expect(route).toContain("احذف الدفعة من كشف حساب");
  });

  it("the customers screen keeps the refusal on the page, not only in a toast", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/customers/page.tsx"), "utf8");
    expect(page).toContain("setListNotice(message)");
    expect(page).toContain("{listNotice && (");
  });
});
