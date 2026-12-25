import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MAX_NAME_LENGTH, nameTooLong } from "@/lib/name-length";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

/**
 * اسم من 197 حرف اتحفظ من غير كلمة.
 *
 * A 197-character name saved without a word: it left its cell, pushed the table
 * into a horizontal scroll and doubled the row height, and it would have been
 * cut on every printed invoice. The limit lives on the server, so a request
 * that skips the form still meets it.
 */
describe("a name has a limit", () => {
  it("accepts a long-but-real company name and refuses a paragraph", () => {
    const real = "شركة النيل للاستيراد والتصدير والتوريدات العمومية وقطع غيار ماكينات التصوير";
    expect(real.length).toBeLessThan(MAX_NAME_LENGTH);
    expect(nameTooLong(real, "اسم العميل")).toBeNull();
    expect(nameTooLong("ا".repeat(MAX_NAME_LENGTH), "اسم العميل")).toBeNull();
    expect(nameTooLong("ا".repeat(MAX_NAME_LENGTH + 1), "اسم العميل")).not.toBeNull();
  });

  it("says which field and how much to cut", () => {
    const problem = nameTooLong("ا".repeat(197), "اسم الصنف");
    expect(problem?.code).toBe("NAME_TOO_LONG");
    expect(problem?.error).toContain("اسم الصنف");
    expect(problem?.error).toContain(String(MAX_NAME_LENGTH));
    expect(problem?.error).toContain("197");
    expect(problem?.fieldErrors.name).toBe(problem?.error);
  });

  it("counts characters the way the person typing counts them", () => {
    // An Arabic letter is one character to the reader, however many bytes it is.
    expect(nameTooLong("م".repeat(120), "اسم")).toBeNull();
    expect(nameTooLong("م".repeat(121), "اسم")).not.toBeNull();
  });

  it("every entity that carries a name checks it on the server", () => {
    const routes = {
      "src/app/api/customers/route.ts": "اسم العميل",
      "src/app/api/customers/[id]/route.ts": "اسم العميل",
      "src/app/api/suppliers/[id]/route.ts": "اسم المورد",
      "src/app/api/products/route.ts": "اسم المنتج",
      "src/app/api/products/[id]/route.ts": "اسم المنتج",
      "src/app/api/companies/route.ts": "اسم الشركة",
      "src/app/api/companies/[id]/route.ts": "اسم الشركة",
      "src/app/api/users/route.ts": "اسم المستخدم",
      "src/app/api/users/[id]/route.ts": "اسم المستخدم",
      "src/app/api/treasury/route.ts": "اسم الخزينة",
      "src/app/api/hr/employees/route.ts": "اسم الموظف",
      "src/app/api/machines/route.ts": "الماركة",
    };
    for (const [file, label] of Object.entries(routes)) {
      const src = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      expect(src, file).toContain("nameTooLong");
      expect(src, file).toContain(label);
    }
  });
});

describe("a voucher dated in the future is asked about", () => {
  const route = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/treasury/transactions/route.ts"),
    "utf8",
  );

  it("the server refuses it without a confirmation", () => {
    expect(route).toContain("FUTURE_DATE_CONFIRM_REQUIRED");
    expect(route).toContain("confirmFutureDate");
    expect(route).toContain("في المستقبل");
  });

  it("the confirmation the screen already sends is enough to go ahead", () => {
    // The voucher screen answers a *_CONFIRM_REQUIRED refusal with
    // confirmWarnings, and a second refusal after that confirmation would leave
    // the accountant with a warning and no way forward.
    expect(route).toContain("body.confirmWarnings !== true");
  });
});

describe("the preview card does not claim a save failed before one was tried", () => {
  it("the error title talks about the preview, not the save", () => {
    expect(ar.ui.theSaveWasStoppedBeforeItStarted).not.toContain("الحفظ ما اتمش");
    expect(en.ui.theSaveWasStoppedBeforeItStarted.toLowerCase()).not.toContain("the save did not go through");
  });
});

describe("the journal says which company's books are on screen", () => {
  it("the entries and ledger tabs carry the company bar", () => {
    const page = fs.readFileSync(
      path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"),
      "utf8",
    );
    expect(page).toContain('{tab !== "trial" && (');
    expect(page).toContain('t("ui.theseFiguresAreFor", { p1: companyName || t("ui.allCompanies") })');
    expect(page).toContain('t("ui.changeTheCompanyFromTheListAbove")');
  });
});

describe("a long name cannot push the table around", () => {
  it("the list cells truncate and keep the whole name in a tooltip", () => {
    const inventory = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/inventory/page.tsx"), "utf8");
    const products = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/products/page.tsx"), "utf8");
    expect(inventory).toContain("<NameText text=");
    expect(products).toContain("max-w-[18rem] truncate");
    expect(products).toContain("title={product.name}");
  });
});

describe("the length check is not buried inside the empty-name branch", () => {
  it("every route closes the required-name block before it checks the length", () => {
    // The first version landed inside `if (!name) { ... }`, so it only ran for
    // an empty name — the one case already refused — and a 197-character
    // customer saved without a word.
    const files = [
      "src/app/api/customers/route.ts",
      "src/app/api/customers/[id]/route.ts",
      "src/app/api/products/route.ts",
      "src/app/api/products/[id]/route.ts",
      "src/app/api/suppliers/[id]/route.ts",
      "src/app/api/companies/route.ts",
      "src/app/api/companies/[id]/route.ts",
      "src/app/api/users/route.ts",
      "src/app/api/users/[id]/route.ts",
      "src/app/api/treasury/route.ts",
    ];
    for (const file of files) {
      const src = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      const check = src.indexOf("nameTooLong(");
      expect(check, file).toBeGreaterThan(-1);
      // The lines just before the check must close whatever block held the
      // required-name refusal, not sit inside it.
      const before = src.slice(Math.max(0, check - 400), check);
      expect(/\n\s*\}\s*\n/.test(before), `${file} still has the check inside the if-block`).toBe(true);
      expect(before).not.toMatch(/NAME_REQUIRED[^\n]*\n\s*$/);
    }
  });

  it("the voucher screen asks about a future date before the preview card", () => {
    const workspace = fs.readFileSync(
      path.join(process.cwd(), "src/components/treasury/TreasuryVoucherWorkspace.tsx"),
      "utf8",
    );
    const ask = workspace.indexOf('t("ui.thisVoucherIsDatedInTheFuture"');
    const preview = workspace.indexOf("await openImpact(payload);");
    expect(ask).toBeGreaterThan(-1);
    expect(ask).toBeLessThan(preview);
  });
});
