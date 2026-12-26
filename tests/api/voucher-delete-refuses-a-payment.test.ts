import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * حذف السند المربوط بدفعة عميل لازم يترفض.
 *
 * The refusal was written into the edit handler and the delete handler kept
 * deleting. The treasury screen deleted a receipt that carried a customer's
 * collection, the customer's card kept the money, and the account was left with
 * a balance no movement proved. A test that only looks for the code anywhere in
 * the file passed while the delete path was wide open, so this one reads the
 * delete handler itself.
 */

const ROUTE = "src/app/api/treasury/transactions/[id]/route.ts";

function source(): string {
  return fs.readFileSync(path.join(process.cwd(), ROUTE), "utf8");
}

function handler(name: string): string {
  const text = source();
  const start = text.indexOf(`async function ${name}(`);
  expect(start, `${name} not found`).toBeGreaterThan(-1);
  const nextHandler = text.indexOf("async function ", start + 10);
  return text.slice(start, nextHandler === -1 ? undefined : nextHandler);
}

describe("a voucher that carries a payment is not deleted alone", () => {
  it("the delete handler refuses before it reaches the deletion", () => {
    const del = handler("DELETE__raw");
    expect(del).toContain("voucherCarriesPayment(existing)");
    // The refusal has to come first: a guard after softDeleteTreasuryTransaction
    // would refuse after the money had already moved.
    expect(del.indexOf("voucherCarriesPayment(existing)")).toBeLessThan(del.indexOf("softDeleteTreasuryTransaction"));
  });

  it("the delete handler reads the payment link off the voucher", () => {
    const del = handler("DELETE__raw");
    expect(del).toContain("customerPaymentId: true");
    expect(del).toContain("supplierPaymentId: true");
  });

  it("the edit handler refuses the same voucher", () => {
    const patch = handler("PATCH__raw");
    expect(patch).toContain("voucherCarriesPayment(existing)");
  });

  it("the refusal says where the payment is really undone", () => {
    const text = source();
    expect(text).toContain("احذف الدفعة من كشف حساب");
    expect(text).toContain("VOUCHER_HAS_PAYMENT");
  });
});

describe("a voucher whose party is archived is not deleted alone", () => {
  it("the delete handler refuses when the party was archived", () => {
    const del = handler("DELETE__raw");
    expect(del).toContain("voucherPartyArchived(existing)");
    expect(del.indexOf("voucherPartyArchived(existing)")).toBeLessThan(del.indexOf("softDeleteTreasuryTransaction"));
  });

  it("the refusal names the archived row and the way back", () => {
    const text = source();
    expect(text).toContain("وهو مؤرشف");
    expect(text).toContain("المؤرشفون");
    expect(text).toContain("VOUCHER_PARTY_ARCHIVED");
  });
});

describe("the payment link is only a refusal while the payment exists", () => {
  it("the guard looks the payment up instead of trusting the id", () => {
    const text = source();
    expect(text).toContain("async function voucherCarriesPayment");
    expect(text).toContain("prisma.customerPayment.findUnique");
    expect(text).toContain("prisma.supplierPayment.findUnique");
    expect(handler("DELETE__raw")).toContain("await voucherCarriesPayment(existing)");
    expect(handler("PATCH__raw")).toContain("await voucherCarriesPayment(existing)");
  });
});

describe("a party with payments is not removed before them", () => {
  it("the supplier delete refuses and says how many payments hold it", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/suppliers/[id]/route.ts"), "utf8");
    expect(route).toContain("SUPPLIER_HAS_PAYMENTS");
    expect(route).toContain("احذف الدفعات الأول من كشف حسابه");
    expect(route.indexOf("SUPPLIER_HAS_PAYMENTS")).toBeLessThan(route.indexOf("await prisma.supplier.delete("));
  });

  it("the customer delete refuses the same way", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/[id]/route.ts"), "utf8");
    expect(route).toContain("CUSTOMER_HAS_PAYMENTS");
    expect(route).toContain("احذف الدفعات الأول من كشف حسابه");
    expect(route.indexOf("CUSTOMER_HAS_PAYMENTS")).toBeLessThan(route.indexOf("await tx.customer.delete("));
  });
});

describe("an archived supplier can come back", () => {
  it("the edit route accepts isActive, which the restore button sends", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/suppliers/[id]/route.ts"), "utf8");
    const whitelist = route.slice(route.indexOf("rejectUnknownFields(body, ["), route.indexOf("]);", route.indexOf("rejectUnknownFields(body, [")));
    expect(whitelist).toContain('"isActive"');
  });
});
