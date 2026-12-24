import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * A discount bigger than the lines must stop the invoice, not zero it.
 *
 * The production walk saved a 1,000 invoice with a 5,000 discount: no refusal,
 * a soft «الإجمالي صفر — متابعة؟» warning, and then SO-2026-000055 at total 0
 * with discount 5,000, marked PAID, and the stock gone. These cases pin the
 * three halves of the answer: the server refuses, the screen refuses first, and
 * a zero invoice is not called paid.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const create = read("src/app/api/sales/route.ts");
const edit = read("src/app/api/sales/[id]/route.ts");
const screen = read("src/app/(dashboard)/sales/page.tsx");

describe("the server refuses a discount larger than the lines", () => {
  for (const [name, source] of [
    ["create", create],
    ["edit", edit],
  ] as const) {
    it(`${name}: refuses with both numbers and the same code`, () => {
      expect(source).toContain('code: "DISCOUNT_EXCEEDS_TOTAL"');
      expect(source).toContain("أكبر من إجمالي البنود");
      expect(source).toContain("discountVal > subtotal + 0.005");
    });

    it(`${name}: no longer clamps the discount to the subtotal`, () => {
      expect(source).not.toContain('Math.min(discountVal, subtotal)');
    });

    it(`${name}: a percentage over 100 is refused too`, () => {
      expect(source).toContain('code: "INVALID_DISCOUNT"');
      expect(source).toContain("discountVal > 100");
    });
  }

  it("the refusal comes before anything is written", () => {
    // The check sits above the transaction that creates the order and moves
    // the stock, so a refused invoice leaves no row and no movement.
    const check = create.indexOf('code: "DISCOUNT_EXCEEDS_TOTAL"');
    const transaction = create.indexOf("auditTransaction(");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(transaction);
  });
});

describe("the screen stops it before sending", () => {
  it("has its own check with the two numbers", () => {
    expect(screen).toContain("discountTooLarge");
    expect(screen).toContain("discountExceedsTotal");
    expect(screen).toContain("discountPercentTooHigh");
  });

  it("shows the message under the discount field", () => {
    expect(screen).toContain("formFieldErrors.discount");
  });

  it("checks it before the soft zero-total warning", () => {
    const guard = screen.indexOf("liveSalesTotals.discountTooLarge");
    const warning = screen.indexOf("liveSalesTotals.total === 0");
    expect(guard).toBeGreaterThan(0);
    expect(warning).toBeGreaterThan(0);
    expect(guard).toBeLessThan(warning);
  });
});

describe("a zero invoice is not called paid", () => {
  it("the status function asks for real money first", () => {
    const source = read("src/lib/payment-status.ts");
    expect(source).toContain('return order.paidAmount > 0 || (order.tradeInTotal || 0) > 0 ? "PAID" : "PENDING";');
  });

  it("a cash invoice worth zero collected nothing", () => {
    expect(create).toContain("total > 0 && (paymentMethod === \"CASH\" || initialPaidAmount >= total)");
  });
});
