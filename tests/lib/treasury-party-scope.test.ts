import { describe, expect, it, vi } from "vitest";
import { isPartyOfAnotherCompany } from "@/lib/treasury-party-scope";

const COMPANY = "company-2";
const OTHER = "company-3";

function client(overrides: Record<string, unknown> = {}) {
  return {
    customer: { findUnique: vi.fn().mockResolvedValue(null) },
    supplier: { findUnique: vi.fn().mockResolvedValue(null) },
    employee: { findUnique: vi.fn().mockResolvedValue(null) },
    investor: { findUnique: vi.fn().mockResolvedValue(null) },
    contract: { findUnique: vi.fn().mockResolvedValue(null) },
    expenseCategory: { findUnique: vi.fn().mockResolvedValue(null) },
    ...overrides,
  };
}

describe("isPartyOfAnotherCompany", () => {
  it("refuses a customer that belongs to another company with no ledger here", async () => {
    const c = client({
      customer: {
        findUnique: vi.fn().mockResolvedValue({ companyId: OTHER, ledgers: [{ companyId: OTHER }] }),
      },
    });
    await expect(isPartyOfAnotherCompany(c, COMPANY, "CUSTOMER", { customerId: "cu-1" })).resolves.toBe(true);
  });

  it("accepts a customer that already has a ledger in this company", async () => {
    const c = client({
      customer: {
        findUnique: vi.fn().mockResolvedValue({ companyId: OTHER, ledgers: [{ companyId: OTHER }, { companyId: COMPANY }] }),
      },
    });
    await expect(isPartyOfAnotherCompany(c, COMPANY, "CUSTOMER", { customerId: "cu-1" })).resolves.toBe(false);
  });

  it("accepts a shared customer that has no company of its own", async () => {
    const c = client({
      customer: { findUnique: vi.fn().mockResolvedValue({ companyId: null, ledgers: [] }) },
    });
    await expect(isPartyOfAnotherCompany(c, COMPANY, "CUSTOMER", { customerId: "cu-1" })).resolves.toBe(false);
  });

  it("accepts a customer of this company", async () => {
    const c = client({
      customer: { findUnique: vi.fn().mockResolvedValue({ companyId: COMPANY, ledgers: [] }) },
    });
    await expect(isPartyOfAnotherCompany(c, COMPANY, "CUSTOMER", { customerId: "cu-1" })).resolves.toBe(false);
  });

  it("refuses a supplier of another company and accepts this company's", async () => {
    const other = client({ supplier: { findUnique: vi.fn().mockResolvedValue({ companyId: OTHER }) } });
    await expect(isPartyOfAnotherCompany(other, COMPANY, "SUPPLIER", { supplierId: "sp-1" })).resolves.toBe(true);
    const own = client({ supplier: { findUnique: vi.fn().mockResolvedValue({ companyId: COMPANY }) } });
    await expect(isPartyOfAnotherCompany(own, COMPANY, "SUPPLIER", { supplierId: "sp-1" })).resolves.toBe(false);
  });

  it("refuses an employee, an investor and an expense category of another company", async () => {
    const c = client({
      employee: { findUnique: vi.fn().mockResolvedValue({ companyId: OTHER }) },
      investor: { findUnique: vi.fn().mockResolvedValue({ companyId: OTHER }) },
      expenseCategory: { findUnique: vi.fn().mockResolvedValue({ companyId: OTHER }) },
    });
    await expect(isPartyOfAnotherCompany(c, COMPANY, "EMPLOYEE", { employeeId: "e-1" })).resolves.toBe(true);
    await expect(isPartyOfAnotherCompany(c, COMPANY, "INVESTOR", { investorId: "i-1" })).resolves.toBe(true);
    await expect(isPartyOfAnotherCompany(c, COMPANY, "EXPENSE", { expenseCategoryId: "x-1" })).resolves.toBe(true);
  });

  it("refuses a contract whose customer belongs to another company", async () => {
    const c = client({
      contract: {
        findUnique: vi.fn().mockResolvedValue({ customer: { companyId: OTHER, ledgers: [{ companyId: OTHER }] } }),
      },
    });
    await expect(
      isPartyOfAnotherCompany(c, COMPANY, "MAINTENANCE_CONTRACT", { contractId: "ct-1" }),
    ).resolves.toBe(true);
  });

  it("stays out of the way when the party cannot be resolved", async () => {
    const missing = client();
    await expect(isPartyOfAnotherCompany(missing, COMPANY, "CUSTOMER", { customerId: "cu-1" })).resolves.toBe(false);
    const noDelegates = {};
    await expect(isPartyOfAnotherCompany(noDelegates, COMPANY, "SUPPLIER", { supplierId: "sp-1" })).resolves.toBe(
      false,
    );
    const failing = client({ supplier: { findUnique: vi.fn().mockRejectedValue(new Error("db down")) } });
    await expect(isPartyOfAnotherCompany(failing, COMPANY, "SUPPLIER", { supplierId: "sp-1" })).resolves.toBe(false);
  });

  it("ignores party types that carry no company", async () => {
    await expect(isPartyOfAnotherCompany(client(), COMPANY, "OTHER", {})).resolves.toBe(false);
  });
});
