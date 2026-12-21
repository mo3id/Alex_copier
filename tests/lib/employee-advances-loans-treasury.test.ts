import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    // The posting path writes and re-writes the voucher's journal entry inside
    // the same transaction, so these delegates have to exist on the mock.
    account: { findFirst: vi.fn(), findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    treasury: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    treasuryTransaction: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    employee: { findUnique: vi.fn() },
    employeeAdvance: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    employeeAdvanceSchedule: {
      aggregate: vi.fn().mockResolvedValue({ _sum: { amount: 0 } }),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    employeeLoan: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    loanInstallment: {
      createMany: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employeeBonus: { updateMany: vi.fn() },
    employeePenalty: { updateMany: vi.fn() },
    payrollRun: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    payrollItem: { create: vi.fn(), deleteMany: vi.fn() },
    payrollItemComponent: { createMany: vi.fn(), deleteMany: vi.fn() },
    journalEntry: { create: vi.fn(), count: vi.fn(), findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn() },
    journalEntryItem: { create: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() },
    approvalLog: { create: vi.fn() },
    expense: { deleteMany: vi.fn() },
    supplierPayment: { deleteMany: vi.fn() },
    customerPayment: { deleteMany: vi.fn() },
    customer: { update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    contract: { update: vi.fn() },
  };

  const db = {
    treasury: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    treasuryTransaction: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    payrollPeriod: { findUnique: vi.fn(), create: vi.fn() },
    payrollRun: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    dailyAttendanceRecord: { findMany: vi.fn() },
    employeeBonus: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employeePenalty: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employeeAdvance: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employeeAdvanceSchedule: {
      aggregate: vi.fn().mockResolvedValue({ _sum: { amount: 0 } }),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
    },
    employeeLoan: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    loanInstallment: {
      createMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };

  return {
    db,
    tx,
    getCompanyHrSettings: vi.fn(),
    validatePayrollAccountMapping: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/services/hr/hr-settings-service", () => ({
  getCompanyHrSettings: mocks.getCompanyHrSettings,
  validatePayrollAccountMapping: mocks.validatePayrollAccountMapping,
  DEFAULT_TAX_BRACKETS: [{ minAnnual: 0, maxAnnual: Infinity, rate: 0 }],
}));

import {
  requestAdvance,
  createLoan,
  repayAdvance,
  earlyPayoffInstallment,
  earlyPayoffLoan,
  cancelAdvance,
  cancelLoan,
  updateAdvance,
  deleteAdvance,
} from "@/lib/services/hr/loan-advance-service";
import { createBonus, createPenalty, rejectBonus, rejectPenalty } from "@/lib/services/hr/bonus-penalty-service";
import { calculatePayrollRun, lockPayrollRun } from "@/lib/services/hr/payroll-service";

const COMPANY = "comp-1";
const EMP = "emp-1";
const ACTOR = "user-1";
const TREASURY = {
  id: "tr-1",
  companyId: COMPANY,
  isActive: true,
  currency: "EGP",
  type: "CASH",
  currentBalance: 500,
  allowNegative: false,
};

describe("Unified Employee Advances, Loans & Treasury Workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Every voucher resolves its treasury account, falling back to the
    // company's cash account (1001); the journal row needs an id.
    vi.mocked(mocks.tx.account.findFirst).mockResolvedValue({ id: "acc-cash", code: "1001", name: "الصندوق" });
    vi.mocked(mocks.tx.journalEntry.create).mockImplementation(async (args: { data: object }) => ({ id: "je-1", ...args.data }));
    mocks.getCompanyHrSettings.mockResolvedValue({
      companyId: COMPANY,
      standardWorkingDays: 30,
      dailyWorkingHours: 8,
      overtimeWeekdayRate: 1.5,
      overtimeWeekendRate: 2,
      absenceDeductionMultiplier: 1,
      lateGraceMinutes: 15,
      maxAdvancePercentOfSalary: 50,
      maxActiveLoansPerEmployee: 1,
      maxLoanSalaryMultiple: 3,
      insuranceEnabled: false,
      taxEnabled: false,
      taxPersonalExemption: 20000,
      taxBrackets: [{ minAnnual: 0, maxAnnual: Infinity, rate: 0 }],
    });

    mocks.db.employee.findUnique.mockResolvedValue({
      id: EMP,
      companyId: COMPANY,
      status: "ACTIVE",
      baseSalary: 10000,
    });
    mocks.tx.employee.findUnique.mockResolvedValue({
      id: EMP,
      companyId: COMPANY,
    });
    mocks.tx.treasury.findUnique.mockResolvedValue(TREASURY);
    mocks.tx.treasury.findFirst.mockResolvedValue(TREASURY);
    mocks.tx.treasury.update.mockResolvedValue({ currentBalance: -1500 });
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    mocks.tx.treasuryTransaction.findUnique.mockResolvedValue(null);
    mocks.tx.treasuryTransaction.findMany.mockResolvedValue([]);
    mocks.tx.treasuryTransaction.create.mockImplementation(async (args: { data: object }) => ({
      id: "tx-new",
      ...args.data,
    }));
  });

  describe("No approval workflow & immediate Treasury posting", () => {
    it("does not allow a draft payroll run to be locked", async () => {
      mocks.db.payrollRun.findUnique.mockResolvedValue({
        id: "run-draft",
        companyId: COMPANY,
        status: "DRAFT",
        Period: { month: 3, year: 2026 },
        Items: [],
      });

      await expect(lockPayrollRun("run-draft", ACTOR)).rejects.toThrow();
      expect(mocks.validatePayrollAccountMapping).not.toHaveBeenCalled();
      expect(mocks.db.payrollRun.update).not.toHaveBeenCalled();
    });

    it("creates an advance from Payroll immediately as APPROVED and disburses from Treasury (allowing negative balance)", async () => {
      mocks.db.employeeAdvance.findFirst.mockResolvedValue(null);
      mocks.db.employeeAdvanceSchedule.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
      mocks.tx.employeeAdvanceSchedule.createMany.mockResolvedValue({ count: 1 });
      mocks.tx.employeeAdvance.create.mockResolvedValue({ id: "adv-1" });
      mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
        id: "adv-1",
        companyId: COMPANY,
        employeeId: EMP,
        amount: 2000,
        status: "APPROVED",
        disbursedAt: null,
        approvedBy: ACTOR,
        approvedAt: new Date(),
      });
      mocks.tx.employeeAdvance.update.mockResolvedValue({ id: "adv-1" });
      mocks.tx.employeeAdvance.findUniqueOrThrow.mockResolvedValue({
        id: "adv-1",
        status: "APPROVED",
        amount: 2000,
        treasuryAccountId: TREASURY.id,
      });

      const result = await requestAdvance({
        companyId: COMPANY,
        employeeId: EMP,
        amount: 2000,
        deductMonth: 12,
        deductYear: 2026,
        reason: "سلفة طارئة",
        actorId: ACTOR,
        treasuryId: TREASURY.id,
      });

      expect(result.status).toBe("APPROVED");
      expect(mocks.tx.employeeAdvance.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "APPROVED",
            approvedBy: ACTOR,
          }),
        }),
      );
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: TREASURY.id },
          data: { currentBalance: { increment: -2000 } },
        }),
      );
      expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            partyType: "EMPLOYEE",
            employeeId: EMP,
            employeePaymentKind: "ADVANCE",
            advanceId: "adv-1",
          }),
        }),
      );

      // Defect 35: the voucher posted its own Dr 1201 / Cr 1001 while the HR
      // journal posted Dr 1300 / Cr 1001, so one payout credited the cash box
      // twice and the advance sat on two accounts. Exactly one entry now: the
      // voucher's, and it must land on 1300 like the HR journal used to.
      const createdEntries = mocks.tx.journalEntry.create.mock.calls.map(
        (call) => (call[0] as { data: { description?: string } }).data,
      );
      expect(createdEntries).toHaveLength(1);
      expect(mocks.tx.account.findFirst).toHaveBeenCalled();
      const lookups = mocks.tx.account.findFirst.mock.calls.map((c) => JSON.stringify((c[0] as { where?: unknown }).where));
      expect(lookups.some((w) => w.includes("1300"))).toBe(true);
      expect(lookups.some((w) => w.includes("1201"))).toBe(false);
    });

    it("prevents duplicate advance creation on idempotent clientRequestId replay", async () => {
      mocks.db.employeeAdvance.findUnique.mockResolvedValueOnce({
        id: "adv-existing",
        status: "APPROVED",
        amount: 1000,
      });

      const result = await requestAdvance({
        companyId: COMPANY,
        employeeId: EMP,
        amount: 1000,
        deductMonth: 12,
        deductYear: 2026,
        reason: "سلفة",
        actorId: ACTOR,
        clientRequestId: "dup-key-1",
      });

      expect(result.id).toBe("adv-existing");
      expect(mocks.db.$transaction).not.toHaveBeenCalled();
    });

    it("creates a loan immediately as DEDUCTING with installments and disburses from Treasury (allowing negative)", async () => {
      mocks.db.employeeLoan.count.mockResolvedValue(0);
      mocks.tx.employeeLoan.create.mockResolvedValue({ id: "loan-1" });
      mocks.tx.employeeLoan.findUnique.mockResolvedValue({
        id: "loan-1",
        companyId: COMPANY,
        employeeId: EMP,
        totalAmount: 6000,
        status: "APPROVED",
        disbursedAt: null,
        approvedBy: ACTOR,
        approvedAt: new Date(),
      });
      mocks.tx.employeeLoan.update.mockResolvedValue({ id: "loan-1", status: "DEDUCTING" });
      mocks.tx.loanInstallment.createMany.mockResolvedValue({ count: 6 });
      mocks.tx.employeeLoan.findUniqueOrThrow.mockResolvedValue({
        id: "loan-1",
        status: "DEDUCTING",
        totalAmount: 6000,
        treasuryAccountId: TREASURY.id,
        Installments: [],
      });

      const loan = await createLoan({
        companyId: COMPANY,
        employeeId: EMP,
        totalAmount: 6000,
        installmentCount: 6,
        startDate: new Date("2026-12-01"),
        reason: "قرض شخصي",
        actorId: ACTOR,
        treasuryId: TREASURY.id,
      });

      expect(loan.status).toBe("DEDUCTING");
      expect(mocks.tx.loanInstallment.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({ installmentNo: 1, amount: 1000, status: "PENDING_PAY" }),
          ]),
        }),
      );
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { currentBalance: { increment: -6000 } },
        }),
      );
      expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            partyType: "EMPLOYEE",
            employeeId: EMP,
            employeePaymentKind: "LOAN",
            loanId: "loan-1",
          }),
        }),
      );
    });

    it("creates bonuses and penalties directly as APPROVED without pending approval", async () => {
      mocks.db.employeeBonus.create.mockImplementation(async (args: { data: object }) => ({
        id: "bon-1",
        ...args.data,
      }));
      mocks.db.employeePenalty.create.mockImplementation(async (args: { data: object }) => ({
        id: "pen-1",
        ...args.data,
      }));

      const bonus = await createBonus({
        companyId: COMPANY,
        employeeId: EMP,
        title: "حافز أداء",
        calcType: "FIXED_AMOUNT",
        amount: 500,
        targetMonth: 12,
        targetYear: 2026,
        actorId: ACTOR,
      });
      const penalty = await createPenalty({
        companyId: COMPANY,
        employeeId: EMP,
        title: "خصم إداري",
        calcType: "FIXED_AMOUNT",
        amount: 200,
        targetMonth: 12,
        targetYear: 2026,
        reason: "تأخير",
        actorId: ACTOR,
      });

      expect(bonus.status).toBe("APPROVED");
      expect(bonus.approvedBy).toBe(ACTOR);
      expect(penalty.status).toBe("APPROVED");
      expect(penalty.approvedBy).toBe(ACTOR);
    });
  });

  describe("Cash Repayments & Cancellations", () => {
    it("repayAdvance closes advance as COMPLETED and posts a RECEIPT to Treasury", async () => {
      mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
        id: "adv-1",
        companyId: COMPANY,
        employeeId: EMP,
        amount: 1500,
        status: "APPROVED",
        disbursedAt: new Date("2026-12-01"),
        disbursedBy: ACTOR,
        approvedBy: ACTOR,
        approvedAt: new Date("2026-12-01"),
        treasuryAccountId: TREASURY.id,
        reason: "سلفة",
      });
      mocks.tx.employeeAdvance.update.mockResolvedValue({
        id: "adv-1",
        status: "COMPLETED",
      });

      const res = await repayAdvance("adv-1", ACTOR, "كاش");

      expect(res.status).toBe("COMPLETED");
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { currentBalance: { increment: 1500 } },
        }),
      );
      expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            voucherType: "RECEIPT",
            direction: "IN",
            partyType: "EMPLOYEE",
            employeePaymentKind: "ADVANCE",
            advanceId: "adv-1",
          }),
        }),
      );
    });

    it("earlyPayoffInstallment marks installment PAID, completes loan on last installment, and posts Treasury RECEIPT", async () => {
      mocks.db.loanInstallment.findUnique.mockResolvedValue({
        id: "inst-2",
        loanId: "loan-1",
        installmentNo: 2,
        amount: 1000,
        status: "PENDING_PAY",
        Loan: {
          id: "loan-1",
          companyId: COMPANY,
          employeeId: EMP,
          disbursedAt: new Date("2026-11-01"),
          treasuryAccountId: TREASURY.id,
          Installments: [
            { id: "inst-1", status: "PAID", amount: 1000 },
            { id: "inst-2", status: "PENDING_PAY", amount: 1000 },
          ],
        },
      });
      mocks.tx.loanInstallment.update.mockResolvedValue({ id: "inst-2", status: "PAID" });
      mocks.tx.employeeLoan.update.mockResolvedValue({ id: "loan-1", status: "COMPLETED" });

      await earlyPayoffInstallment("inst-2", ACTOR);

      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { currentBalance: { increment: 1000 } } }),
      );
      expect(mocks.tx.employeeLoan.update).toHaveBeenCalledWith({
        where: { id: "loan-1" },
        data: { status: "COMPLETED" },
      });
    });

    it("earlyPayoffLoan closes remaining installments and posts single Treasury RECEIPT", async () => {
      mocks.db.employeeLoan.findUnique.mockResolvedValue({
        id: "loan-1",
        companyId: COMPANY,
        employeeId: EMP,
        disbursedAt: new Date("2026-11-01"),
        treasuryAccountId: TREASURY.id,
        Installments: [
          { id: "inst-2", status: "PENDING_PAY", amount: 1500 },
          { id: "inst-3", status: "PENDING_PAY", amount: 1500 },
        ],
      });
      mocks.tx.loanInstallment.updateMany.mockResolvedValue({ count: 2 });
      mocks.tx.employeeLoan.update.mockResolvedValue({ id: "loan-1", status: "COMPLETED" });

      await earlyPayoffLoan("loan-1", ACTOR);

      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { currentBalance: { increment: 3000 } } }),
      );
      expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            voucherType: "RECEIPT",
            direction: "IN",
            amount: 3000,
            loanId: "loan-1",
          }),
        }),
      );
    });

    it("cancelAdvance reverses the Treasury payout and cancels the advance", async () => {
      mocks.tx.employeeAdvance.findUnique
        .mockResolvedValueOnce({
          id: "adv-1",
          companyId: COMPANY,
          employeeId: EMP,
          status: "APPROVED",
          payrollItemId: null,
          reason: "سلفة",
        })
        .mockResolvedValueOnce({
          id: "adv-1",
          status: "APPROVED",
          payrollItemId: null,
          reason: "سلفة",
        });
      mocks.tx.treasuryTransaction.findMany.mockResolvedValue([
        { id: "tx-pay-1", voucherType: "PAYMENT", reversedTransactionId: null },
      ]);
      mocks.tx.treasuryTransaction.findUnique
        .mockResolvedValueOnce({
          id: "tx-pay-1",
          companyId: COMPANY,
          treasuryId: TREASURY.id,
          direction: "OUT",
          voucherType: "PAYMENT",
          status: "POSTED",
          amount: 1000,
          voucherNumber: "PAY-2026-0001",
          partyType: "EMPLOYEE",
          employeeId: EMP,
          employeePaymentKind: "ADVANCE",
          advanceId: "adv-1",
          loanId: null,
        })
        .mockResolvedValueOnce(null);
      mocks.tx.employeeAdvance.update.mockResolvedValue({ id: "adv-1", status: "REJECTED" });
      mocks.tx.employeeAdvance.findUniqueOrThrow.mockResolvedValue({
        id: "adv-1",
        status: "REJECTED",
      });

      const cancelled = await cancelAdvance("adv-1", ACTOR, "إدخال خاطئ");

      expect(cancelled.status).toBe("REJECTED");
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { currentBalance: { increment: 1000 } } }),
      );
    });

    it("cancelLoan blocks cancellation if any installment is already PAID", async () => {
      mocks.tx.employeeLoan.findUnique.mockResolvedValue({
        id: "loan-1",
        status: "DEDUCTING",
        Installments: [{ id: "inst-1", status: "PAID", payrollItemId: null }],
      });

      await expect(cancelLoan("loan-1", ACTOR)).rejects.toThrow(
        "لا يمكن إلغاء قرض تم سداد أو خصم أحد أقساطه",
      );
    });

    it("allows cancelling an unlocked bonus/penalty, but blocks once COMPLETED in payroll", async () => {
      mocks.db.employeeBonus.findUnique.mockResolvedValueOnce({
        id: "bon-1",
        status: "APPROVED",
        payrollItemId: null,
        reason: "حافز",
      });
      mocks.db.employeeBonus.update.mockResolvedValueOnce({ id: "bon-1", status: "REJECTED" });

      const res = await rejectBonus("bon-1", ACTOR, "خطأ");
      expect(res.status).toBe("REJECTED");

      mocks.db.employeePenalty.findUnique.mockResolvedValueOnce({
        id: "pen-1",
        status: "COMPLETED",
        payrollItemId: "pi-1",
      });

      await expect(rejectPenalty("pen-1", ACTOR)).rejects.toThrow(
        "لا يمكن إلغاء جزاء تم خصمه بالفعل في كشف الرواتب",
      );
    });
  });

  describe("Advances full CRUD (update & delete with atomic treasury sync)", () => {
    it("updates schedule/reason on a disbursed advance without creating duplicate treasury payouts", async () => {
      const existingAdv = {
        id: "adv-crud-1",
        companyId: COMPANY,
        employeeId: EMP,
        amount: 1000,
        deductMonth: 12,
        deductYear: 2026,
        requestDate: new Date("2026-12-01"),
        reason: "سلفة قديمة",
        status: "APPROVED",
        payrollItemId: null,
        disbursedAt: new Date("2026-12-01"),
      };
      mocks.db.employeeAdvance.findUnique.mockResolvedValue(existingAdv);
      mocks.db.employeeAdvance.findFirst.mockResolvedValue(null);
      mocks.tx.employeeAdvance.findUnique.mockResolvedValue(existingAdv);
      mocks.tx.treasuryTransaction.findMany.mockResolvedValue([
        {
          id: "tx-pay-crud",
          treasuryId: TREASURY.id,
          voucherType: "PAYMENT",
          amount: 1000,
          employeeId: EMP,
          reversedTransactionId: null,
        },
      ]);
      mocks.tx.employeeAdvance.update.mockResolvedValue({ ...existingAdv, deductMonth: 1, deductYear: 2027, reason: "سلفة محدثة" });
      mocks.tx.treasuryTransaction.update.mockResolvedValue({ id: "tx-pay-crud" });
      mocks.tx.employeeAdvance.findUniqueOrThrow.mockResolvedValue({
        ...existingAdv,
        deductMonth: 1,
        deductYear: 2027,
        reason: "سلفة محدثة",
      });

      const updated = await updateAdvance("adv-crud-1", ACTOR, {
        deductMonth: 1,
        deductYear: 2027,
        reason: "سلفة محدثة",
      });

      expect(updated.deductMonth).toBe(1);
      expect(updated.deductYear).toBe(2027);
      expect(mocks.tx.treasuryTransaction.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "tx-pay-crud" },
          data: expect.objectContaining({ description: "سلفة محدثة" }),
        }),
      );
      expect(mocks.tx.treasuryTransaction.create).not.toHaveBeenCalled();
    });

    it("updates advance amount by atomically reversing old treasury payout and posting new payout", async () => {
      const existingAdv = {
        id: "adv-crud-2",
        companyId: COMPANY,
        employeeId: EMP,
        amount: 1000,
        deductMonth: 12,
        deductYear: 2026,
        requestDate: new Date("2026-12-01"),
        reason: "سلفة",
        status: "APPROVED",
        payrollItemId: null,
        disbursedAt: new Date("2026-12-01"),
      };
      mocks.db.employeeAdvance.findUnique.mockResolvedValue(existingAdv);
      mocks.db.employeeAdvance.findFirst.mockResolvedValue(null);
      mocks.tx.employeeAdvance.findUnique
        .mockResolvedValueOnce(existingAdv) // updateAdvance check
        .mockResolvedValueOnce({ id: "adv-crud-2", status: "APPROVED", payrollItemId: null, reason: "سلفة" }) // inside reverseTreasuryTransaction
        .mockResolvedValueOnce({ id: "adv-crud-2", companyId: COMPANY, employeeId: EMP, amount: 1500, status: "APPROVED", disbursedAt: null, approvedBy: ACTOR, approvedAt: new Date() }); // inside postTreasuryTransaction
      mocks.tx.treasuryTransaction.findMany.mockResolvedValue([
        {
          id: "tx-pay-2",
          treasuryId: TREASURY.id,
          voucherType: "PAYMENT",
          amount: 1000,
          employeeId: EMP,
          reversedTransactionId: null,
        },
      ]);
      mocks.tx.treasuryTransaction.findUnique
        .mockResolvedValueOnce({
          id: "tx-pay-2",
          companyId: COMPANY,
          treasuryId: TREASURY.id,
          direction: "OUT",
          voucherType: "PAYMENT",
          status: "POSTED",
          amount: 1000,
          voucherNumber: "PAY-2026-0002",
          partyType: "EMPLOYEE",
          employeeId: EMP,
          employeePaymentKind: "ADVANCE",
          advanceId: "adv-crud-2",
          loanId: null,
        })
        .mockResolvedValueOnce(null);
      mocks.tx.employeeAdvance.update.mockResolvedValue({ ...existingAdv, amount: 1500 });
      mocks.tx.employeeAdvance.findUniqueOrThrow.mockResolvedValue({ ...existingAdv, amount: 1500 });

      const updated = await updateAdvance("adv-crud-2", ACTOR, { amount: 1500 });

      expect(updated.amount).toBe(1500);
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { currentBalance: { increment: 1000 } } }),
      );
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { currentBalance: { increment: -1500 } } }),
      );
    });

    it("deletes a disbursed advance by reversing its active treasury payout first", async () => {
      mocks.tx.employeeAdvance.findUnique
        .mockResolvedValueOnce({
          id: "adv-del-1",
          companyId: COMPANY,
          employeeId: EMP,
          status: "APPROVED",
          payrollItemId: null,
        })
        .mockResolvedValueOnce({
          id: "adv-del-1",
          status: "APPROVED",
          payrollItemId: null,
          reason: "سلفة",
        });
      mocks.tx.treasuryTransaction.findMany.mockResolvedValue([
        { id: "tx-pay-del", voucherType: "PAYMENT", reversedTransactionId: null },
      ]);
      mocks.tx.treasuryTransaction.findUnique
        .mockResolvedValueOnce({
          id: "tx-pay-del",
          companyId: COMPANY,
          treasuryId: TREASURY.id,
          direction: "OUT",
          voucherType: "PAYMENT",
          status: "POSTED",
          amount: 800,
          voucherNumber: "PAY-2026-0003",
          partyType: "EMPLOYEE",
          employeeId: EMP,
          employeePaymentKind: "ADVANCE",
          advanceId: "adv-del-1",
          loanId: null,
        })
        .mockResolvedValueOnce(null);
      mocks.tx.employeeAdvance.update.mockResolvedValue({ id: "adv-del-1", status: "REJECTED" });
      mocks.tx.treasuryTransaction.deleteMany.mockResolvedValue({ count: 0 });
      mocks.tx.employeeAdvanceSchedule.deleteMany.mockResolvedValue({ count: 0 });
      mocks.tx.employeeAdvance.delete.mockResolvedValue({ id: "adv-del-1" });

      const res = await deleteAdvance("adv-del-1", ACTOR);

      expect(res).toEqual({ ok: true, id: "adv-del-1" });
      expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { currentBalance: { increment: 800 } } }),
      );
      expect(mocks.tx.employeeAdvance.delete).toHaveBeenCalledWith({ where: { id: "adv-del-1" } });
    });

    it("blocks deleting an advance already deducted in payroll", async () => {
      mocks.tx.employeeAdvance.findUnique.mockResolvedValue({
        id: "adv-locked",
        status: "COMPLETED",
        payrollItemId: "pi-1",
      });

      await expect(deleteAdvance("adv-locked", ACTOR)).rejects.toThrow(
        "لا يمكن حذف سلفة تم خصمها في كشف الرواتب",
      );
    });
  });

  describe("Direct Payroll Run without approval step", () => {
    it("calculates directly to APPROVED and locks directly without separate approval", async () => {
      const period = {
        id: "per-1",
        month: 12,
        year: 2026,
        startDate: new Date("2026-12-01"),
        endDate: new Date("2026-12-31"),
      };
      mocks.db.payrollPeriod.findUnique.mockResolvedValue(period);
      mocks.db.payrollRun.findUnique.mockResolvedValue(null);
      mocks.db.employee.findMany.mockResolvedValue([
        { id: EMP, baseSalary: 10000, SalaryComponents: [] },
      ]);
      mocks.db.dailyAttendanceRecord.findMany.mockResolvedValue([]);
      mocks.db.loanInstallment.findMany.mockResolvedValue([
        { id: "inst-1", amount: 1000, Loan: { employeeId: EMP } },
      ]);
      mocks.db.employeeAdvanceSchedule.findMany.mockResolvedValue([]);
      mocks.db.employeeAdvance.findMany.mockResolvedValue([
        { id: "adv-1", employeeId: EMP, amount: 2000 },
      ]);
      mocks.db.employeeBonus.findMany.mockResolvedValue([]);
      mocks.db.employeePenalty.findMany.mockResolvedValue([]);
      mocks.tx.payrollRun.create.mockResolvedValue({ id: "run-1" });
      mocks.tx.payrollItem.create.mockResolvedValue({ id: "pi-1" });
      mocks.tx.payrollRun.findUnique.mockResolvedValue({
        id: "run-1",
        status: "APPROVED",
        totalGross: 10000,
        totalDeductions: 3000,
        totalNet: 7000,
      });

      const calcRun = await calculatePayrollRun({
        companyId: COMPANY,
        month: 12,
        year: 2026,
        actorId: ACTOR,
      });

      expect(calcRun?.status).toBe("APPROVED");
      expect(mocks.db.loanInstallment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            Loan: { companyId: COMPANY, status: { in: ["APPROVED", "DEDUCTING"] } },
          }),
        }),
      );

      // Now lock directly even if status was CALCULATED (e.g. legacy run)
      mocks.db.payrollRun.findUnique.mockResolvedValueOnce({
        id: "run-1",
        companyId: COMPANY,
        status: "CALCULATED",
        totalGross: 10000,
        totalDeductions: 3000,
        totalNet: 7000,
        totalAdvances: 2000,
        totalLoanInstallments: 1000,
        totalCompanyInsurance: 0,
        totalEmployeeInsurance: 0,
        totalTax: 0,
        totalPenalties: 0,
        totalAbsenceDeductions: 0,
        totalLateDeductions: 0,
        Period: period,
        Items: [{ id: "pi-1", employeeId: EMP, advancesAmount: 2000 }],
      });
      mocks.validatePayrollAccountMapping.mockResolvedValue({
        isValid: true,
        missingAccounts: [],
        accountIds: {
          payrollExpense: "acc-exp",
          salariesPayable: "acc-pay",
          treasury: "acc-tr",
          advances: "acc-adv",
          loans: "acc-loan",
        },
      });
      mocks.tx.payrollRun.update.mockResolvedValue({ id: "run-1", status: "LOCKED" });
      mocks.tx.employeeAdvanceSchedule.findMany.mockResolvedValue([{ id: "sch-1", advanceId: "adv-1", companyId: COMPANY, employeeId: EMP, month: 3, year: 2026, amount: 2000, status: "PENDING", Advance: { id: "adv-1", createdAt: new Date(), status: "APPROVED" } }]);
      mocks.tx.employeeAdvanceSchedule.update.mockResolvedValue({});
      mocks.tx.employeeAdvanceSchedule.count.mockResolvedValue(0);
      mocks.tx.employeeAdvance.findMany.mockResolvedValue([]);
      mocks.tx.employeeAdvance.update.mockResolvedValue({});
      mocks.tx.loanInstallment.findMany.mockResolvedValue([{ id: "inst-1", loanId: "loan-1" }]);
      mocks.tx.loanInstallment.count.mockResolvedValue(0);
      mocks.tx.journalEntry.create.mockResolvedValue({ id: "je-1" });

      const locked = await lockPayrollRun("run-1", ACTOR);
      expect(locked.run.status).toBe("LOCKED");
      expect(mocks.tx.employeeAdvanceSchedule.update).toHaveBeenCalled();
      expect(mocks.tx.employeeAdvance.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "adv-1" }, data: expect.objectContaining({ status: "COMPLETED" }) }));
      expect(mocks.tx.employeeLoan.update).toHaveBeenCalledWith({
        where: { id: "loan-1" },
        data: { status: "COMPLETED" },
      });
    });
  });
});
