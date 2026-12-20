import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    treasury: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    employee: { findUnique: vi.fn() },
    employeeAdvance: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    employeeLoan: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    loanInstallment: { createMany: vi.fn(), count: vi.fn() },
    investor: { findUnique: vi.fn() },
    contract: { findUnique: vi.fn(), update: vi.fn() },
    expense: { create: vi.fn(), deleteMany: vi.fn() },
    expenseCategory: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    customerPayment: { create: vi.fn(), deleteMany: vi.fn() },
    supplier: { findUnique: vi.fn() },
    supplierPayment: { create: vi.fn(), deleteMany: vi.fn() },
    salesOrder: { findMany: vi.fn(), update: vi.fn() },
    // The journal is written inside the same transaction, so the mock carries
    // the delegates the posting path reaches for.
    journalEntry: { create: vi.fn(), count: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
    journalEntryItem: { create: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() },
    account: { findFirst: vi.fn(), findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
    customerPayment: { create: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    expense: { create: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
  };
  return {
    prisma: { $transaction: vi.fn() },
    getEffectiveTotal: vi.fn(),
    recalculatePaymentStatus: vi.fn(),
    tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/payment-status", () => ({
  getEffectiveTotal: mocks.getEffectiveTotal,
  recalculatePaymentStatus: mocks.recalculatePaymentStatus,
}));

import { postTreasuryTransaction, reverseTreasuryTransaction } from "@/lib/treasury";

const COMPANY = "company-1";
const ACTOR = "user-1";
const TREASURY = {
  id: "treasury-1",
  companyId: COMPANY,
  isActive: true,
  currency: "EGP",
  type: "CASH",
  currentBalance: 10000,
  allowNegative: true,
};

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    companyId: COMPANY,
    treasuryId: TREASURY.id,
    direction: "OUT" as const,
    voucherType: "PAYMENT" as const,
    amount: 500,
    description: "test voucher",
    createdBy: ACTOR,
    ...overrides,
  };
}

describe("treasury voucher party modules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The posting path resolves the treasury's account, falling back to the
    // company's cash account (1001). Without it the voucher is refused, which
    // is the correct behaviour for an unlinked treasury but not what these
    // tests are about.
    vi.mocked(mocks.tx.account.findFirst).mockResolvedValue({ id: "acc-cash", code: "1001", name: "الصندوق" });
    vi.mocked(mocks.tx.journalEntry.create).mockImplementation(async (args: { data: object }) => ({ id: "je-1", ...args.data }));
    vi.mocked(mocks.tx.treasury.findUnique).mockResolvedValue(TREASURY);
    vi.mocked(mocks.tx.treasury.update).mockResolvedValue({ currentBalance: 9500 });
    vi.mocked(mocks.tx.treasuryTransaction.findFirst).mockResolvedValue(null);
    vi.mocked(mocks.tx.treasuryTransaction.create).mockImplementation(async (args: { data: object }) => ({
      id: "tx-1",
      ...args.data,
    }));
    vi.mocked(mocks.tx.employee.findUnique).mockResolvedValue({ id: "emp-1", companyId: COMPANY });
    vi.mocked(mocks.tx.employeeAdvance.findFirst).mockResolvedValue(null);
    vi.mocked(mocks.tx.employeeAdvance.create).mockResolvedValue({ id: "adv-new" });
    vi.mocked(mocks.tx.employeeAdvance.update).mockResolvedValue({});
    vi.mocked(mocks.tx.employeeLoan.create).mockResolvedValue({ id: "loan-new" });
    vi.mocked(mocks.tx.employeeLoan.update).mockResolvedValue({});
    vi.mocked(mocks.tx.loanInstallment.createMany).mockResolvedValue({ count: 1 });
    vi.mocked(mocks.tx.loanInstallment.count).mockResolvedValue(0);
    vi.mocked(mocks.tx.investor.findUnique).mockResolvedValue({
      id: "inv-1",
      companyId: COMPANY,
      isActive: true,
    });
    vi.mocked(mocks.tx.contract.update).mockResolvedValue({});
    vi.mocked(mocks.getEffectiveTotal).mockImplementation(async (_tx, _id, total) => total);
    vi.mocked(mocks.recalculatePaymentStatus).mockResolvedValue(undefined);
  });

  it("disburses an approved employee advance and stores the party links", async () => {
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
      id: "adv-1",
      companyId: COMPANY,
      employeeId: "emp-1",
      amount: 500,
      status: "APPROVED",
      disbursedAt: null,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
        advanceId: "adv-1",
      }),
    );

    expect(mocks.tx.employeeAdvance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "adv-1" },
        data: expect.objectContaining({
          disbursedBy: ACTOR,
          disbursementMethod: "CASH",
        }),
      }),
    );
    expect(mocks.getEffectiveTotal).not.toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          partyType: "EMPLOYEE",
          employeeId: "emp-1",
          employeePaymentKind: "ADVANCE",
          advanceId: "adv-1",
        }),
      }),
    );
  });

  it("creates a distinct immediate advance instead of linking an existing approved advance", async () => {
    mocks.tx.employeeAdvance.findFirst.mockResolvedValue({
      id: "adv-1",
      companyId: COMPANY,
      employeeId: "emp-1",
      amount: 500,
      status: "APPROVED",
      disbursedAt: null,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
      }),
    );

    expect(mocks.tx.employeeAdvance.create).toHaveBeenCalled();
    expect(mocks.tx.employeeAdvance.update).not.toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ advanceId: "adv-new" }),
      }),
    );
  });

  it("creates and disburses a new advance when none is selected", async () => {
    mocks.tx.employeeAdvance.findFirst.mockResolvedValue(null);

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
      }),
    );

    expect(mocks.tx.employeeAdvance.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: COMPANY,
          employeeId: "emp-1",
          amount: 500,
          status: "APPROVED",
          disbursedBy: ACTOR,
          treasuryAccountId: TREASURY.id,
        }),
      }),
    );
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ advanceId: "adv-new" }),
      }),
    );
  });

  it("allows an advance payment to take the treasury below zero when overridden", async () => {
    mocks.tx.treasury.findUnique.mockResolvedValue({
      ...TREASURY,
      allowNegative: false,
      currentBalance: 100,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
        allowNegativeOverride: true,
      }),
    );

    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { currentBalance: { increment: -500 } },
      }),
    );
  });

  it("does not keep party links that do not match the selected party", async () => {
    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "SALARY",
        advanceId: "adv-other",
        contractId: "contract-other",
      }),
    );

    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: "emp-1",
          employeePaymentKind: "SALARY",
          advanceId: null,
          contractId: null,
        }),
      }),
    );
  });

  it("rejects an advance voucher whose amount differs from the approved advance", async () => {
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
      id: "adv-1",
      companyId: COMPANY,
      employeeId: "emp-1",
      amount: 700,
      status: "APPROVED",
      disbursedAt: null,
    });

    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({
          partyType: "EMPLOYEE",
          employeeId: "emp-1",
          employeePaymentKind: "ADVANCE",
          advanceId: "adv-1",
        }),
      ),
    ).rejects.toMatchObject({ code: "ADVANCE_AMOUNT_MISMATCH" });

    expect(mocks.tx.employeeAdvance.update).not.toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).not.toHaveBeenCalled();
  });

  it("creates and disburses a new loan directly when no loanId is selected", async () => {
    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "LOAN",
        amount: 6000,
        installmentCount: 6,
        loanStartDate: new Date("2026-12-01"),
      }),
    );

    expect(mocks.tx.employeeLoan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: COMPANY,
          employeeId: "emp-1",
          totalAmount: 6000,
          installmentCount: 6,
          monthlyAmount: 1000,
          status: "DEDUCTING",
          approvedBy: ACTOR,
          disbursedBy: ACTOR,
          treasuryAccountId: TREASURY.id,
        }),
      }),
    );
    expect(mocks.tx.loanInstallment.createMany).toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeePaymentKind: "LOAN",
          loanId: "loan-new",
        }),
      }),
    );
  });

  it("asks before an employee loan takes the treasury below zero", async () => {
    mocks.tx.treasury.findUnique.mockResolvedValue({
      ...TREASURY,
      allowNegative: false,
      currentBalance: 100,
    });

    // Employee payments used to bypass the balance check entirely; they now
    // need the same acceptance and written reason as any other payment.
    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({
          partyType: "EMPLOYEE",
          employeeId: "emp-1",
          employeePaymentKind: "LOAN",
          amount: 3000,
          installmentCount: 3,
        }),
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_TREASURY_BALANCE" });

    // A treasury that allows an overdraft can proceed, but only with the
    // acceptance and the written reason.
    mocks.tx.treasury.findUnique.mockResolvedValue({
      ...TREASURY,
      allowNegative: true,
      currentBalance: 100,
    });
    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({
          partyType: "EMPLOYEE",
          employeeId: "emp-1",
          employeePaymentKind: "LOAN",
          amount: 3000,
          installmentCount: 3,
        }),
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED" });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "LOAN",
        amount: 3000,
        installmentCount: 3,
        confirmInsufficientBalance: true,
        insufficientBalanceReason: "سلفة موظف قبل التحصيل",
      }),
    );

    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { currentBalance: { increment: -3000 } },
      }),
    );
  });

  it("returns the existing transaction for an idempotent clientRequestId without double-charging", async () => {
    mocks.tx.treasuryTransaction.findUnique.mockResolvedValueOnce({
      id: "tx-existing",
      voucherNumber: "PAY-2026-0099",
    });

    const result = await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
        clientRequestId: "req-abc-123",
      }),
    );

    expect(result).toMatchObject({ id: "tx-existing", voucherNumber: "PAY-2026-0099" });
    expect(mocks.tx.treasury.update).not.toHaveBeenCalled();
    expect(mocks.tx.employeeAdvance.create).not.toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).not.toHaveBeenCalled();
  });

  it("disburses an approved loan and moves it to deducting status", async () => {
    mocks.tx.employeeLoan.findUnique.mockResolvedValue({
      id: "loan-1",
      companyId: COMPANY,
      employeeId: "emp-1",
      totalAmount: 500,
      status: "APPROVED",
      disbursedAt: null,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        partyType: "EMPLOYEE",
        employeeId: "emp-1",
        employeePaymentKind: "LOAN",
        loanId: "loan-1",
      }),
    );

    expect(mocks.tx.employeeLoan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "loan-1" },
        data: expect.objectContaining({
          status: "DEDUCTING",
          treasuryAccountId: TREASURY.id,
        }),
      }),
    );
  });

  it("rejects an investor payment from another company", async () => {
    mocks.tx.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      companyId: "other-company",
      isActive: true,
    });

    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({ partyType: "INVESTOR", investorId: "inv-1" }),
      ),
    ).rejects.toMatchObject({ code: "INVESTOR_COMPANY_MISMATCH" });
  });

  it("records a maintenance contract receipt and increases amountPaid", async () => {
    mocks.tx.contract.findUnique.mockResolvedValue({
      id: "contract-1",
      contractNumber: "MT-001",
      // The merged enum: MAINTENANCE was folded into MAINTENANCE_ONLY, and the
      // receipt now checks the contract type against the collection type.
      contractType: "MAINTENANCE_ONLY",
      value: 5000,
      amountPaid: 1000,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        direction: "IN",
        voucherType: "RECEIPT",
        partyType: "MAINTENANCE_CONTRACT",
        contractId: "contract-1",
      }),
    );

    expect(mocks.tx.contract.update).toHaveBeenCalledWith({
      where: { id: "contract-1" },
      data: { amountPaid: { increment: 500 } },
    });
  });

  it("rejects a rental collection against a maintenance contract", async () => {
    mocks.tx.contract.findUnique.mockResolvedValue({
      id: "contract-1",
      contractNumber: "MT-001",
      contractType: "MAINTENANCE_ONLY",
      value: 5000,
      amountPaid: 1000,
    });

    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({
          direction: "IN",
          voucherType: "RECEIPT",
          partyType: "RENTAL",
          contractId: "contract-1",
        }),
      ),
    ).rejects.toMatchObject({ code: "CONTRACT_TYPE_MISMATCH" });
  });

  it("rejects a contract collection above the remaining balance", async () => {
    mocks.tx.contract.findUnique.mockResolvedValue({
      id: "contract-1",
      contractNumber: "MT-001",
      contractType: "MAINTENANCE_ONLY",
      value: 5000,
      amountPaid: 4800,
    });

    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({
          direction: "IN",
          voucherType: "RECEIPT",
          partyType: "MAINTENANCE_CONTRACT",
          contractId: "contract-1",
        }),
      ),
    ).rejects.toMatchObject({ code: "CONTRACT_OVERPAYMENT" });
  });

  it("requires contract receipts to use a receipt voucher", async () => {
    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({ partyType: "MAINTENANCE_CONTRACT", contractId: "contract-1" }),
      ),
    ).rejects.toMatchObject({ code: "CONTRACT_RECEIPT_ONLY" });
  });

  it("requires employee payments to use a payment voucher", async () => {
    await expect(
      postTreasuryTransaction(
        mocks.tx as never,
        baseInput({
          direction: "IN",
          voucherType: "RECEIPT",
          partyType: "EMPLOYEE",
          employeeId: "emp-1",
          employeePaymentKind: "SALARY",
        }),
      ),
    ).rejects.toMatchObject({ code: "EMPLOYEE_PAYMENT_ONLY" });
  });

  it("reversal cancels an unsettled advance and clears disbursement", async () => {
    mocks.tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-original",
        companyId: COMPANY,
        treasuryId: TREASURY.id,
        direction: "OUT",
        voucherType: "PAYMENT",
        status: "POSTED",
        amount: 500,
        voucherNumber: "PAY-2026-0001",
        expenseId: null,
        supplierPaymentId: null,
        customerPaymentId: null,
        customerId: null,
        partyType: "EMPLOYEE",
        supplierId: null,
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
        advanceId: "adv-1",
        loanId: null,
        investorId: null,
        contractId: null,
        expenseCategoryId: null,
      })
      .mockResolvedValueOnce(null);
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
      id: "adv-1",
      status: "APPROVED",
      payrollItemId: null,
      reason: "سلفة",
    });
    mocks.tx.employeeAdvance.update.mockResolvedValue({});

    await reverseTreasuryTransaction(mocks.tx as never, "tx-original", ACTOR, "خطأ إدخال");

    expect(mocks.tx.employeeAdvance.update).toHaveBeenCalledWith({
      where: { id: "adv-1" },
      data: {
        status: "REJECTED",
        disbursedBy: null,
        disbursedAt: null,
        disbursementMethod: null,
        treasuryAccountId: null,
        reason: "سلفة [ملغاة: خطأ إدخال]",
      },
    });
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reversedTransactionId: "tx-original",
          advanceId: "adv-1",
        }),
      }),
    );
  });

  it("refuses reversing an advance already settled in payroll or cash", async () => {
    mocks.tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-original",
        companyId: COMPANY,
        treasuryId: TREASURY.id,
        direction: "OUT",
        voucherType: "PAYMENT",
        status: "POSTED",
        amount: 500,
        voucherNumber: "PAY-2026-0001",
        expenseId: null,
        supplierPaymentId: null,
        customerPaymentId: null,
        customerId: null,
        partyType: "EMPLOYEE",
        supplierId: null,
        employeeId: "emp-1",
        employeePaymentKind: "ADVANCE",
        advanceId: "adv-1",
        loanId: null,
        investorId: null,
        contractId: null,
        expenseCategoryId: null,
      })
      .mockResolvedValueOnce(null);
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
      id: "adv-1",
      status: "COMPLETED",
      payrollItemId: "pi-1",
      reason: "سلفة",
    });

    await expect(
      reverseTreasuryTransaction(mocks.tx as never, "tx-original", ACTOR),
    ).rejects.toMatchObject({ code: "ADVANCE_ALREADY_SETTLED" });
    expect(mocks.tx.treasury.update).not.toHaveBeenCalled();
  });

  it("uses $executeRaw (not void $queryRaw) for advisory voucher locks", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const queryRaw = vi.fn();
    const txWithRaw = {
      ...mocks.tx,
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
    };

    await postTreasuryTransaction(
      txWithRaw as never,
      baseInput({ partyType: "OTHER", description: "lock check" }),
    );

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("posts a supplier receipt (refund) after verifying company ownership", async () => {
    mocks.tx.supplier.findUnique.mockResolvedValue({
      id: "sup-1",
      companyId: COMPANY,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        direction: "IN",
        voucherType: "RECEIPT",
        partyType: "SUPPLIER",
        supplierId: "sup-1",
      }),
    );

    expect(mocks.tx.supplierPayment.create).not.toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          voucherType: "RECEIPT",
          direction: "IN",
          partyType: "SUPPLIER",
          supplierId: "sup-1",
        }),
      }),
    );
  });

  it("posts an investor receipt after verifying active company membership", async () => {
    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        direction: "IN",
        voucherType: "RECEIPT",
        partyType: "INVESTOR",
        investorId: "inv-1",
      }),
    );

    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          voucherType: "RECEIPT",
          direction: "IN",
          partyType: "INVESTOR",
          investorId: "inv-1",
        }),
      }),
    );
  });

  it("updates customer debt, ledger, payment, and orders on customer receipt", async () => {
    mocks.tx.customer.findUnique.mockResolvedValue({
      id: "cust-1",
      remainingDebt: 1500,
    });
    mocks.tx.salesOrder.findMany.mockResolvedValue([
      { id: "so-1", total: 1000, paidAmount: 200, companyId: COMPANY },
    ]);
    mocks.tx.customerPayment.create.mockResolvedValue({ id: "cp-1" });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        direction: "IN",
        voucherType: "RECEIPT",
        partyType: "CUSTOMER",
        customerId: "cust-1",
        amount: 500,
      }),
    );

    expect(mocks.tx.customer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "cust-1" },
        data: expect.objectContaining({ remainingDebt: 1000 }),
      }),
    );
    expect(mocks.tx.customerLedger.upsert).toHaveBeenCalled();
    expect(mocks.tx.customerPayment.create).toHaveBeenCalled();
    expect(mocks.tx.salesOrder.update).toHaveBeenCalled();
  });

  it("increases customer debt and ledger on customer cash payout", async () => {
    mocks.tx.customer.findUnique.mockResolvedValue({
      id: "cust-1",
      remainingDebt: -500,
    });

    await postTreasuryTransaction(
      mocks.tx as never,
      baseInput({
        direction: "OUT",
        voucherType: "PAYMENT",
        partyType: "CUSTOMER",
        customerId: "cust-1",
        amount: 300,
      }),
    );

    expect(mocks.tx.customer.update).toHaveBeenCalledWith({
      where: { id: "cust-1" },
      data: { remainingDebt: -200 },
    });
    expect(mocks.tx.customerLedger.upsert).toHaveBeenCalledWith({
      where: { customerId_companyId: { customerId: "cust-1", companyId: COMPANY } },
      update: { balance: { increment: 300 } },
      create: { customerId: "cust-1", companyId: COMPANY, balance: 300 },
    });
  });
});
