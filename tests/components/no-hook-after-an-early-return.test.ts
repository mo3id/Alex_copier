import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * الهوكس بتشتغل بنفس الترتيب في كل رسمة.
 *
 * `useSaveOnce` was added to the supplier payment modal *after* the
 * `if (!open || !supplier) return null` line, so the number of hooks changed the
 * moment the modal closed: React answers with error #310 and the suppliers
 * screen stops rendering. A hook after a conditional return is always this bug,
 * so the check is on the order of the lines, not on a run.
 */

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

describe("no hook runs after a conditional return", () => {
  const files = [
    "src/components/RecordSupplierPaymentModal.tsx",
    "src/components/treasury/TreasuryVoucherWorkspace.tsx",
    "src/app/(dashboard)/customers/page.tsx",
  ];

  it("useSaveOnce is taken before any early return in the same component", () => {
    for (const rel of files) {
      const text = read(rel);
      const hook = text.indexOf("useSaveOnce()");
      expect(hook, `${rel} does not use the save lock`).toBeGreaterThan(-1);
      const earlyReturn = text.indexOf("if (!open || !supplier) return null;");
      if (earlyReturn === -1) continue;
      expect(hook, `${rel}: the save lock is created after a conditional return`).toBeLessThan(earlyReturn);
    }
  });
});

describe("the error screen speaks Arabic, not framework", () => {
  it("does not print the raw exception in the page", () => {
    const screen = read("src/app/(dashboard)/error.tsx");
    // The details stay in the console and in the error log.
    expect(screen).toContain("console.error");
    expect(screen).toContain("reportClientError");
    expect(screen).not.toContain("info.details ||");
    expect(screen).not.toContain("min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center\">\n      <pre");
  });
});

describe("the guide says what editing a voucher does to the journal", () => {
  it("names the three entries a corrected voucher leaves", () => {
    const guides = read("src/lib/guides-content.ts");
    expect(guides).toContain("٣ قيود");
    expect(guides).toContain("قيد عكس");
    expect(guides).toContain("عدد القيود مش مقياس");
  });
});

describe("the transfer form sends one request per click", () => {
  it("takes the save lock before it posts", () => {
    const page = read("src/app/(dashboard)/treasury/page.tsx");
    const lock = page.indexOf("const transferSave = useSaveOnce();");
    const handler = page.indexOf("const handleTransferSubmit");
    expect(lock).toBeGreaterThan(-1);
    expect(handler).toBeGreaterThan(lock);
    const body = page.slice(handler, handler + 1400);
    expect(body).toContain("if (!transferSave.begin()) return;");
    expect(body.indexOf("if (!transferSave.begin()) return;")).toBeLessThan(body.indexOf('fetch("/api/treasury/transactions"'));
  });
});
