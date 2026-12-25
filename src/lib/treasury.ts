import { createHash, randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { getEffectiveTotal, recalculatePaymentStatus } from "@/lib/payment-status";
import { calculateInstallments } from "@/lib/hr/installments";
import { INSUFFICIENT_FUNDS_CONFIRM_CODE, insufficientFundsMessage, readOverdraftConfirmation } from "./treasury-funds";
import { writeDeleteAudit } from "./guarded-delete";
import { auditEntryDeletion } from "@/lib/audit";
import { syncExpenseJournal, deleteExpenseJournal, EXPENSE_JE_REF } from "./expense-journal";
import { postTreasuryVoucherJournal, TREASURY_JE_REF } from "./treasury-journal";
import { closeOutJournalEntries } from "./journal-reversal";
import { postJournalEntry } from "@/lib/accounting/journal";
import type {
  TreasuryEmployeePaymentKind,
  TreasuryPartyType,
  TreasuryTxDirection,
  TreasuryTxStatus,
  TreasuryVoucherType,
} from "@/generated/prisma/client";

const MAINTENANCE_CONTRACT_TYPES = new Set([
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "VISIT",
  "WARRANTY",
]);

export function isMaintenanceContractType(contractType: string): boolean {
  return MAINTENANCE_CONTRACT_TYPES.has(contractType);
}

export type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export function idempotentRecordId(prefix: string, companyId: string, key: string): string {
  const digest = createHash("sha256").update(`${companyId}:${key}`).digest("hex");
  return `${prefix}_${digest}`;
}

const TREASURY_TX_INCLUDE = {
  treasury: { select: { id: true, name: true, code: true, type: true, currency: true, currentBalance: true } },
  company: { select: { id: true, name: true, nameAr: true } },
  customer: { select: { id: true, name: true } },
  supplier: { select: { id: true, name: true } },
  employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } },
  advance: { select: { id: true, amount: true, status: true } },
  loan: { select: { id: true, totalAmount: true, status: true } },
  investor: { select: { id: true, name: true } },
  contract: { select: { id: true, contractNumber: true, contractType: true, value: true, amountPaid: true } },
  expenseCategory: { select: { id: true, name: true } },
  createdByUser: { select: { id: true, name: true } },
} as const;

export class TreasuryError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * Finds an active treasury belonging strictly to `companyId` (preferring `preferredId`
 * if provided and owned by the same company), or throws TreasuryError if none exists.
 */
export async function requireCompanyTreasury(
  tx: PrismaTx,
  companyId: string,
  preferredId?: string | null,
) {
  if (preferredId && typeof tx.treasury.findUnique === "function") {
    const preferred = await tx.treasury.findUnique({ where: { id: preferredId } });
    if (preferred && preferred.isActive && preferred.companyId === companyId) {
      return preferred;
    }
  }
  const existingDefault = await tx.treasury.findFirst({
    where: { companyId, isDefault: true, isActive: true },
  });
  if (existingDefault) return existingDefault;

  const firstActive = await tx.treasury.findFirst({
    where: { companyId, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (firstActive) return firstActive;

  throw new TreasuryError(
    "الشركة لا تحتوي على خزينة نشطة — أنشئ خزينة للشركة أولاً",
    "NO_COMPANY_TREASURY",
    400,
  );
}

/**
 * Ensures a company has an active default treasury ("الخزينة الرئيسية").
 * Returns the default treasury, or the first active treasury, or creates one.
 */
export async function ensureDefaultTreasury(tx: PrismaTx, companyId: string) {
  const existingDefault = await tx.treasury.findFirst({
    where: { companyId, isDefault: true, isActive: true },
  });
  if (existingDefault) return existingDefault;

  const firstActive = await tx.treasury.findFirst({
    where: { companyId, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  if (firstActive) return firstActive;

  // Never fall back to a shared (companyId: null) treasury: each company must use its own treasury.
  return tx.treasury.upsert({
    where: { companyId_code: { companyId, code: "MAIN" } },
    create: {
      companyId,
      code: "MAIN",
      name: "الخزينة الرئيسية",
      type: "CASH",
      currency: "EGP",
      openingBalance: 0,
      currentBalance: 0,
      allowNegative: true,
      isDefault: true,
      isActive: true,
    },
    update: { isActive: true, isDefault: true },
  });
}

export async function validateTreasuryForCompany(
  tx: PrismaTx,
  treasuryId: string | null,
  companyId: string | null,
) {
  if (!treasuryId) return null;
  if (!companyId) {
    throw new TreasuryError("يجب تحديد الشركة لاستخدام هذه الخزينة", "TREASURY_COMPANY_REQUIRED", 400);
  }

  const treasury = await tx.treasury.findFirst({
    where: {
      id: treasuryId,
      isActive: true,
      OR: [{ companyId }, { companyId: null }],
    },
    select: { id: true, name: true, companyId: true },
  });
  if (!treasury) {
    // Say which treasury and which company, so the accountant sees the two
    // sides instead of a flat "not valid".
    const [picked, movement] = await Promise.all([
      tx.treasury.findUnique({ where: { id: treasuryId }, select: { name: true, companyId: true, isActive: true } }),
      tx.company.findUnique({ where: { id: companyId }, select: { name: true } }),
    ]);
    const ownerCompany = picked?.companyId
      ? await tx.company.findUnique({ where: { id: picked.companyId }, select: { name: true } })
      : null;
    const detail = picked
      ? `الخزينة «${picked.name}» تتبع «${ownerCompany?.name ?? "شركة تانية"}»، والحركة متسجلة على «${movement?.name ?? companyId}».`
      : `الخزينة المطلوبة مش موجودة.`;
    throw new TreasuryError(
      picked && !picked.isActive
        ? `${detail} الخزينة متوقفة — فعّلها أو اختار غيرها.`
        : `${detail} اختار خزينة الشركة الصح أو غيّر الشركة.`,
      "TREASURY_INVALID",
      400,
    );
  }
  return treasury.id;
}

/**
 * The company a voucher's company-bound effects belong to.
 *
 * A voucher on the shared treasury carries no company of its own: its
 * beneficiary stands in for it, and the posting company is the last resort for
 * rows written before the column became optional. A voucher with none of the
 * three cannot post or undo a company-bound effect, so it is refused with the
 * fix named rather than booked against a company nobody chose.
 */
export function voucherEffectCompanyId(row: {
  companyId?: string | null;
  beneficiaryCompanyId?: string | null;
  voucherNumber?: string | null;
}): string {
  const resolved = row.companyId ?? row.beneficiaryCompanyId ?? null;
  if (!resolved) {
    throw new TreasuryError(
      `السند ${row.voucherNumber ?? ""} مش مربوط بشركة، ومفيش جهة مستفيدة تحدد الشركة اللي الأثر المالي يتحسب عليها. حدّد الجهة المستفيدة على السند، أو سجّل الحركة على خزينة الشركة.`.replace("  ", " "),
      "VOUCHER_COMPANY_REQUIRED",
      400,
    );
  }
  return resolved;
}

/**
 * Generates a sequential voucher number per company, voucher type, and year.
 * Example: RCV-2026-0001, PAY-2026-0001, TRF-2026-0001.
 *
 * The shared treasury belongs to no company, so its vouchers carry the group's
 * own series instead of borrowing a company's: RCV-MAIN-0001, PAY-MAIN-0001,
 * TRF-MAIN-0001. A shared-treasury receipt numbered RCV-2026-0014 read as
 * company 2's voucher, which is the one confusion nobody can afford on a
 * treasury that three companies share. MAIN is a single running series, not
 * year-scoped, so the number keeps the same shape for good.
 */
export async function nextVoucherNumber(
  tx: PrismaTx,
  companyId: string | null,
  voucherType: TreasuryVoucherType,
  date: Date = new Date(),
): Promise<string> {
  const prefix =
    voucherType === "RECEIPT" ? "RCV" : voucherType === "PAYMENT" ? "PAY" : "TRF";
  const shared = companyId === null;
  const year = date.getFullYear();
  const base = shared ? `${prefix}-MAIN-` : `${prefix}-${year}-`;
  const lockKey = `treasury-voucher:${shared ? "MAIN" : companyId}:${voucherType}:${shared ? "all" : year}`;

  if (typeof tx.$executeRaw === "function") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
  } else if (typeof tx.$queryRaw === "function") {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)::text`;
  }

  const latest = await tx.treasuryTransaction.findFirst({
    where: {
      // The MAIN series is the group's, so it is not narrowed to a company.
      ...(shared ? {} : { companyId }),
      voucherNumber: { startsWith: base },
    },
    orderBy: { voucherNumber: "desc" },
    select: { voucherNumber: true },
  });

  let seq = 1;
  if (latest?.voucherNumber) {
    const tail = latest.voucherNumber.slice(base.length);
    const parsed = Number.parseInt(tail, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      seq = parsed + 1;
    }
  }

  return `${base}${String(seq).padStart(4, "0")}`;
}

/**
 * Auto-distribute a customer payment across outstanding (unpaid, non-cash)
 * sales orders using FIFO by orderDate. Shared between CustomerPayment API
 * and Treasury RECEIPT transactions.
 */
export async function distributeCustomerPaymentToOrders(
  tx: PrismaTx,
  customerId: string,
  preferredCompanyId: string | null,
  paymentAmount: number,
): Promise<{ applied: number; primaryCompanyId: string | null }> {
  const unpaidOrders = await tx.salesOrder.findMany({
    where: {
      customerId,
      paymentMethod: { not: "CASH" },
      paymentStatus: { notIn: ["PAID"] },
      ...(preferredCompanyId ? { companyId: preferredCompanyId } : {}),
    },
    select: { id: true, total: true, paidAmount: true, companyId: true },
    orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
  });

  let remaining = paymentAmount;
  let primaryCompanyId: string | null = preferredCompanyId;

  for (const order of unpaidOrders) {
    if (remaining <= 0) break;
    const effectiveTotal = await getEffectiveTotal(tx, order.id, order.total);
    const outstanding = effectiveTotal - order.paidAmount;
    if (outstanding <= 0) continue;

    const applied = Math.min(remaining, outstanding);
    remaining -= applied;

    await tx.salesOrder.update({
      where: { id: order.id },
      data: { paidAmount: { increment: applied } },
    });

    await recalculatePaymentStatus(tx, order.id);

    if (!primaryCompanyId) primaryCompanyId = order.companyId;
  }

  return { applied: paymentAmount - remaining, primaryCompanyId };
}

/**
 * Undo distributeCustomerPaymentToOrders for a reversed/deleted customer
 * receipt: take the amount back off the customer's non-cash orders, newest
 * first, and refresh each order's payment status. Without this the order keeps
 * paidAmount for money that was handed back, so deleting that order later left
 * a phantom balance on the customer.
 */
export async function undistributeCustomerPaymentFromOrders(
  tx: PrismaTx,
  customerId: string,
  companyId: string | null,
  amount: number,
): Promise<number> {
  if (typeof tx.salesOrder?.findMany !== "function") return 0;
  const orders = await tx.salesOrder.findMany({
    where: {
      customerId,
      paymentMethod: { not: "CASH" },
      paidAmount: { gt: 0 },
      ...(companyId ? { companyId } : {}),
    },
    select: { id: true, paidAmount: true },
    orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
  });
  let remaining = amount;
  for (const order of orders) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, order.paidAmount);
    remaining -= take;
    await tx.salesOrder.update({ where: { id: order.id }, data: { paidAmount: { decrement: take } } });
    await recalculatePaymentStatus(tx, order.id);
  }
  return amount - remaining;
}

export interface PostTreasuryTxInput {
  companyId: string;
  treasuryId?: string | null;
  /**
   * Which company a movement on the shared treasury was for. Reporting only:
   * the cash and the balance stay on the shared treasury.
   */
  beneficiaryCompanyId?: string | null;
  direction: TreasuryTxDirection;
  voucherType: TreasuryVoucherType;
  amount: number;
  transactionDate?: Date;
  description: string;
  partyType?: TreasuryPartyType;
  customerId?: string | null;
  supplierId?: string | null;
  employeeId?: string | null;
  employeePaymentKind?: TreasuryEmployeePaymentKind | null;
  advanceId?: string | null;
  loanId?: string | null;
  deductMonth?: number | null;
  deductYear?: number | null;
  installmentCount?: number | null;
  loanStartDate?: Date | null;
  investorId?: string | null;
  contractId?: string | null;
  expenseCategoryId?: string | null;
  expenseCategoryName?: string | null;
  expenseId?: string | null;
  customerPaymentId?: string | null;
  supplierPaymentId?: string | null;
  purchaseOrderId?: string | null;
  settlementId?: string | null;
  returnTransactionId?: string | null;
  workshopBookId?: string | null;
  transferGroupId?: string | null;
  reversedTransactionId?: string | null;
  clientRequestId?: string | null;
  status?: TreasuryTxStatus;
  createdBy: string;
  skipSideEffects?: boolean;
  /**
   * "skip" is for callers that post their own entry for this voucher (a sale
   * receipt, a customer or supplier payment, a payroll payout). Everything else
   * leaves it out and the voucher posts its own entry here.
   */
  accounting?: "post" | "skip";
  allowNegativeOverride?: boolean;
  /** Set when the user accepted an overdraft for this payment. */
  confirmInsufficientBalance?: boolean;
  /** Why the treasury is being overdrawn; required with the confirmation and kept in the approval log. */
  insufficientBalanceReason?: string;
}

/**
 * Posts (or creates as PENDING) a treasury transaction inside an existing
 * Prisma transaction, updating the treasury balance and syncing linked
 * operational modules (CustomerPayment, SupplierPayment, Expense) atomically.
 */
export async function postTreasuryTransaction(
  tx: PrismaTx,
  input: PostTreasuryTxInput,
) {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new TreasuryError("المبلغ يجب أن يكون رقماً أكبر من صفر", "AMOUNT_INVALID", 400);
  }

  const description = input.description?.trim();
  if (!description) {
    throw new TreasuryError("البيان / الوصف مطلوب", "DESCRIPTION_REQUIRED", 400);
  }

  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 120)
      : null;
  const txId = clientRequestId ? idempotentRecordId("tx", input.companyId, clientRequestId) : null;

  if (txId) {
    const idempLockKey = `treasury-idemp:${input.companyId}:${clientRequestId}`;
    if (typeof tx.$executeRaw === "function") {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${idempLockKey})::bigint)`;
    } else if (typeof tx.$queryRaw === "function") {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${idempLockKey})::bigint)::text`;
    }
    const existingTx = await tx.treasuryTransaction.findUnique({
      where: { id: txId },
      include: TREASURY_TX_INCLUDE,
    });
    if (existingTx) {
      return existingTx;
    }
  }

  const treasury = input.treasuryId
    ? await tx.treasury.findUnique({ where: { id: input.treasuryId } })
    : await ensureDefaultTreasury(tx, input.companyId);

  if (!treasury) {
    throw new TreasuryError("الخزينة غير موجودة", "TREASURY_NOT_FOUND", 404);
  }
  // The company of a movement is the company of its treasury. Callers that pass
  // a different one are refused rather than silently corrected, so the screen
  // can tell the accountant which of the two is wrong.
  // A movement on a company's treasury belongs to that company, so a
  // beneficiary pointing somewhere else is refused rather than stored: it would
  // read as spend for a company that never touched this money.
  if (treasury.companyId !== null && input.beneficiaryCompanyId && input.beneficiaryCompanyId !== treasury.companyId) {
    const [beneficiary, owner] = await Promise.all([
      tx.company.findUnique({ where: { id: input.beneficiaryCompanyId }, select: { name: true } }),
      tx.company.findUnique({ where: { id: treasury.companyId }, select: { name: true } }),
    ]);
    throw new TreasuryError(
      `الخزينة «${treasury.name}» بتاعة «${owner?.name ?? treasury.companyId}»، والجهة المستفيدة «${beneficiary?.name ?? input.beneficiaryCompanyId}». الجهة المستفيدة بتتحدد على الخزينة المشتركة بس، أو تكون نفس شركة الخزينة.`,
      "BENEFICIARY_MISMATCH",
      400,
    );
  }
  if (treasury.companyId !== null && treasury.companyId !== input.companyId) {
    // Name both sides: "it does not belong to this company" left the accountant
    // guessing which of the two was wrong.
    const [treasuryCompany, movementCompany] = await Promise.all([
      tx.company.findUnique({ where: { id: treasury.companyId }, select: { name: true } }),
      tx.company.findUnique({ where: { id: input.companyId }, select: { name: true } }),
    ]);
    throw new TreasuryError(
      `الخزينة «${treasury.name}» تتبع «${treasuryCompany?.name ?? treasury.companyId}»، والحركة متسجلة على «${movementCompany?.name ?? input.companyId}». اختار خزينة الشركة الصح أو غيّر الشركة.`,
      "TREASURY_COMPANY_MISMATCH",
      400,
    );
  }
  if (!treasury.isActive) {
    throw new TreasuryError("هذه الخزينة غير نشطة", "TREASURY_INACTIVE", 400);
  }

  const status: TreasuryTxStatus = input.status ?? "POSTED";
  const txDate = input.transactionDate ?? new Date();
  // The series belongs to the treasury's owner, not to whoever is posting: a
  // voucher on the shared treasury takes the group's MAIN series instead of
  // borrowing the posting company's number, so the two can never be confused.
  const voucherNumber = await nextVoucherNumber(tx, treasury.companyId, input.voucherType, txDate);
  const partyType: TreasuryPartyType = input.partyType ?? "OTHER";

  if (!input.skipSideEffects) {
    if (partyType === "EMPLOYEE" && input.voucherType !== "PAYMENT") {
      throw new TreasuryError("مدفوعات الموظفين يجب أن تكون إذن صرف", "EMPLOYEE_PAYMENT_ONLY", 400);
    }
    if (
      (partyType === "MAINTENANCE_CONTRACT" || partyType === "RENTAL") &&
      input.voucherType !== "RECEIPT"
    ) {
      throw new TreasuryError("تحصيل العقود يجب أن يكون إذن استلام", "CONTRACT_RECEIPT_ONLY", 400);
    }
  }

  let balanceAfter: number | null = null;
  let expenseId = input.expenseId ?? null;
  let customerPaymentId = input.customerPaymentId ?? null;
  let supplierPaymentId = input.supplierPaymentId ?? null;
  let autoAdvanceId: string | null = null;
  let autoLoanId: string | null = null;
  // What the customer owed before this receipt moved the balance. The journal
  // needs it: reading the debt after the update made every collection look like
  // an overpayment, so it landed on 2102 advances instead of closing 1100.
  let customerReceivableBefore: number | null = null;

  if (status === "POSTED") {
    const delta = input.direction === "IN" ? amount : -amount;
    // The rule is about the result, not about the treasury's setting: if this
    // payment would leave the treasury below zero, the user hears the numbers
    // and writes a reason. `allowNegative` only decides what happens next —
    // a treasury that forbids an overdraft refuses outright, one that allows it
    // proceeds after the warning. `allowNegativeOverride` is reserved for
    // internal postings that must never be blocked (reversing a voucher).
    const skipFundsCheck = Boolean(input.allowNegativeOverride);
    if (!skipFundsCheck && input.direction === "OUT" && treasury.currentBalance < amount) {
      const numbers = insufficientFundsMessage({
        treasuryName: treasury.name,
        balance: treasury.currentBalance,
        amount,
      });
      if (!treasury.allowNegative) {
        throw new TreasuryError(
          `${numbers}\nهذه الخزينة لا تسمح بالسحب على المكشوف، فالمبلغ مرفوض. حوّل من خزينة أخرى أو عدّل إعداد الخزينة.`,
          "INSUFFICIENT_TREASURY_BALANCE",
          400,
        );
      }
      const reason = typeof input.insufficientBalanceReason === "string" ? input.insufficientBalanceReason.trim() : "";
      if (!input.confirmInsufficientBalance || !reason) {
        throw new TreasuryError(numbers, INSUFFICIENT_FUNDS_CONFIRM_CODE, 409);
      }
      await writeDeleteAudit(tx, {
        userId: input.createdBy,
        action: "TREASURY_PAYMENT_OVERDRAFT",
        entityType: "Treasury",
        entityId: treasury.id,
        reason,
        details: numbers.replace(/\n/g, " | "),
      });
    }

    const updatedTreasury = await tx.treasury.update({
      where: { id: treasury.id },
      data: { currentBalance: { increment: delta } },
      select: { currentBalance: true },
    });
    balanceAfter = updatedTreasury.currentBalance;

    if (!input.skipSideEffects) {
      if (input.voucherType === "RECEIPT" && partyType === "CUSTOMER") {
        if (!input.customerId) {
          throw new TreasuryError("يجب تحديد العميل", "CUSTOMER_REQUIRED", 400);
        }
        const customer = await tx.customer.findUnique({
          where: { id: input.customerId },
          select: { id: true, remainingDebt: true },
        });
        if (!customer) {
          throw new TreasuryError("العميل غير موجود", "CUSTOMER_NOT_FOUND", 404);
        }

        customerReceivableBefore = Math.max(0, Math.round(Number(customer.remainingDebt ?? 0) * 100) / 100);

        await distributeCustomerPaymentToOrders(tx, input.customerId, input.companyId, amount);

        await tx.customer.update({
          where: { id: input.customerId },
          data: {
            remainingDebt: customer.remainingDebt - amount,
            lastPaymentDate: txDate,
          },
        });

        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: input.customerId, companyId: input.companyId } },
          update: { balance: { decrement: amount } },
          create: { customerId: input.customerId, companyId: input.companyId, balance: -amount },
        });

        const payment = await tx.customerPayment.create({
          data: {
            customerId: input.customerId,
            companyId: input.companyId,
            treasuryId: treasury.id,
            amount,
            paymentDate: txDate,
            notes: `[${voucherNumber}] ${description}`,
          },
        });
        customerPaymentId = payment.id;
      } else if (input.voucherType === "PAYMENT" && partyType === "CUSTOMER") {
        if (!input.customerId) {
          throw new TreasuryError("يجب تحديد العميل", "CUSTOMER_REQUIRED", 400);
        }
        const customer = await tx.customer.findUnique({
          where: { id: input.customerId },
          select: { id: true, remainingDebt: true },
        });
        if (!customer) {
          throw new TreasuryError("العميل غير موجود", "CUSTOMER_NOT_FOUND", 404);
        }

        await tx.customer.update({
          where: { id: input.customerId },
          data: { remainingDebt: customer.remainingDebt + amount },
        });

        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: input.customerId, companyId: input.companyId } },
          update: { balance: { increment: amount } },
          create: { customerId: input.customerId, companyId: input.companyId, balance: amount },
        });
      } else if (partyType === "SUPPLIER") {
        if (!input.supplierId) {
          throw new TreasuryError("يجب تحديد المورد", "SUPPLIER_REQUIRED", 400);
        }
        const supplier = await tx.supplier.findUnique({
          where: { id: input.supplierId },
          select: { id: true, companyId: true },
        });
        if (!supplier) {
          throw new TreasuryError("المورد غير موجود", "SUPPLIER_NOT_FOUND", 404);
        }
        if (supplier.companyId !== input.companyId) {
          throw new TreasuryError("المورد لا يتبع الشركة المختارة", "SUPPLIER_COMPANY_MISMATCH", 400);
        }

        if (input.voucherType === "PAYMENT") {
          const sp = await tx.supplierPayment.create({
            data: {
              supplierId: input.supplierId,
              companyId: input.companyId,
              treasuryId: treasury.id,
              amount,
              paymentDate: txDate,
              paymentMethod: treasury.type === "BANK" ? "BANK" : "CASH",
              docNumber: voucherNumber,
              notes: description,
            },
          });
          supplierPaymentId = sp.id;
        }
      } else if (input.voucherType === "PAYMENT" && partyType === "EMPLOYEE") {
        if (!input.employeeId) {
          throw new TreasuryError("يجب تحديد الموظف", "EMPLOYEE_REQUIRED", 400);
        }
        const employee = await tx.employee.findUnique({
          where: { id: input.employeeId },
          select: { id: true, companyId: true, baseSalary: true },
        });
        if (!employee) {
          throw new TreasuryError("الموظف غير موجود", "EMPLOYEE_NOT_FOUND", 404);
        }
        if (employee.companyId !== input.companyId) {
          throw new TreasuryError("الموظف لا يتبع الشركة المختارة", "EMPLOYEE_COMPANY_MISMATCH", 400);
        }

        const paymentKind: TreasuryEmployeePaymentKind = input.employeePaymentKind ?? "SALARY";
        if (paymentKind === "ADVANCE") {
          if (input.advanceId) {
            const advance = await tx.employeeAdvance.findUnique({
              where: { id: input.advanceId },
              select: {
                id: true,
                companyId: true,
                employeeId: true,
                amount: true,
                status: true,
                disbursedAt: true,
                approvedBy: true,
                approvedAt: true,
              },
            });
            if (!advance) {
              throw new TreasuryError("السلفة غير موجودة", "ADVANCE_NOT_FOUND", 404);
            }
            if (advance.companyId !== input.companyId || advance.employeeId !== input.employeeId) {
              throw new TreasuryError("السلفة لا تخص الموظف أو الشركة المختارة", "ADVANCE_MISMATCH", 400);
            }
            if (advance.status === "REJECTED" || advance.status === "COMPLETED" || advance.disbursedAt) {
              throw new TreasuryError("السلفة مصروفة أو مغلقة بالفعل", "ADVANCE_NOT_DISBURSABLE", 400);
            }
            if (Math.abs(advance.amount - amount) > 0.005) {
              throw new TreasuryError(
                `مبلغ الإذن يجب أن يساوي مبلغ السلفة (${advance.amount.toFixed(2)})`,
                "ADVANCE_AMOUNT_MISMATCH",
                400,
              );
            }
            await tx.employeeAdvance.update({
              where: { id: advance.id },
              data: {
                status: "APPROVED",
                approvedBy: advance.approvedBy ?? input.createdBy,
                approvedAt: advance.approvedAt ?? txDate,
                disbursedBy: input.createdBy,
                disbursedAt: txDate,
                disbursementMethod: treasury.type === "BANK" ? "BANK" : "CASH",
                treasuryAccountId: treasury.id,
              },
            });
            autoAdvanceId = advance.id;
          } else {
            const deductMonth = input.deductMonth ?? txDate.getMonth() + 1;
            const deductYear = input.deductYear ?? txDate.getFullYear();
            if (!Number.isInteger(deductMonth) || deductMonth < 1 || deductMonth > 12 || !Number.isInteger(deductYear) || deductYear < 2000 || deductYear > 2100) {
              throw new TreasuryError("شهر أو سنة الخصم غير صحيحة", "INVALID_PERIOD", 400);
            }
            const created = await tx.employeeAdvance.create({
              data: {
                ...(clientRequestId
                  ? { id: idempotentRecordId("adv", input.companyId, clientRequestId) }
                  : {}),
                companyId: input.companyId,
                employeeId: input.employeeId,
                amount,
                requestDate: txDate,
                deductMonth,
                deductYear,
                reason: description,
                status: "APPROVED",
                approvedBy: input.createdBy,
                approvedAt: txDate,
                disbursedBy: input.createdBy,
                disbursedAt: txDate,
                disbursementMethod: treasury.type === "BANK" ? "BANK" : "CASH",
                treasuryAccountId: treasury.id,
              },
              select: { id: true },
            });
            autoAdvanceId = created.id;
            const advSchedApi = (tx as unknown as {
              employeeAdvanceSchedule?: {
                aggregate: (args: unknown) => Promise<{ _sum: { amount: number | null } }>;
                createMany: (args: unknown) => Promise<unknown>;
              };
            }).employeeAdvanceSchedule;
            if (advSchedApi?.aggregate && advSchedApi?.createMany) {
              const salary = Math.max(0, Number(employee.baseSalary || 0));
              if (salary <= 0) {
                await advSchedApi.createMany({
                  data: [{ advanceId: created.id, companyId: input.companyId, employeeId: input.employeeId, month: deductMonth, year: deductYear, amount, status: "PENDING" }],
                });
              } else {
                const schedules: Array<{ month: number; year: number; amount: number }> = [];
                let rem = Math.round(amount * 100) / 100;
                let m = deductMonth;
                let y = deductYear;
                let guard = 0;
                while (rem > 0.005 && guard < 60) {
                  const existing = await advSchedApi.aggregate({
                    where: { companyId: input.companyId, employeeId: input.employeeId, month: m, year: y, status: { in: ["PENDING", "DEDUCTED"] } },
                    _sum: { amount: true },
                  });
                  const used = Math.round(Number(existing?._sum?.amount || 0) * 100) / 100;
                  const avail = Math.max(0, Math.round((salary - used) * 100) / 100);
                  const alloc = Math.round(Math.min(rem, avail) * 100) / 100;
                  if (alloc > 0.005) {
                    schedules.push({ month: m, year: y, amount: alloc });
                    rem = Math.round((rem - alloc) * 100) / 100;
                  }
                  if (m === 12) { m = 1; y += 1; } else { m += 1; }
                  guard += 1;
                }
                if (rem > 0.005) {
                  if (schedules.length === 0) schedules.push({ month: deductMonth, year: deductYear, amount: rem });
                  else schedules[schedules.length - 1].amount = Math.round((schedules[schedules.length - 1].amount + rem) * 100) / 100;
                }
                if (schedules.length > 0) {
                  await advSchedApi.createMany({
                    data: schedules.map((s) => ({
                      advanceId: created.id,
                      companyId: input.companyId,
                      employeeId: input.employeeId!,
                      month: s.month,
                      year: s.year,
                      amount: s.amount,
                      status: "PENDING",
                    })),
                  });
                }
              }
            }
          }
        } else if (paymentKind === "LOAN") {
          if (input.loanId) {
            const loan = await tx.employeeLoan.findUnique({
              where: { id: input.loanId },
              select: {
                id: true,
                companyId: true,
                employeeId: true,
                totalAmount: true,
                status: true,
                disbursedAt: true,
                approvedBy: true,
                approvedAt: true,
              },
            });
            if (!loan) {
              throw new TreasuryError("القرض غير موجود", "LOAN_NOT_FOUND", 404);
            }
            if (loan.companyId !== input.companyId || loan.employeeId !== input.employeeId) {
              throw new TreasuryError("القرض لا يخص الموظف أو الشركة المختارة", "LOAN_MISMATCH", 400);
            }
            if (loan.status === "REJECTED" || loan.status === "COMPLETED" || loan.disbursedAt) {
              throw new TreasuryError("القرض مصروف أو مغلق بالفعل", "LOAN_NOT_DISBURSABLE", 400);
            }
            if (Math.abs(loan.totalAmount - amount) > 0.005) {
              throw new TreasuryError(
                `مبلغ الإذن يجب أن يساوي إجمالي القرض (${loan.totalAmount.toFixed(2)})`,
                "LOAN_AMOUNT_MISMATCH",
                400,
              );
            }
            await tx.employeeLoan.update({
              where: { id: loan.id },
              data: {
                approvedBy: loan.approvedBy ?? input.createdBy,
                approvedAt: loan.approvedAt ?? txDate,
                disbursedBy: input.createdBy,
                disbursedAt: txDate,
                disbursementMethod: treasury.type === "BANK" ? "BANK" : "CASH",
                treasuryAccountId: treasury.id,
                status: "DEDUCTING",
              },
            });
            autoLoanId = loan.id;
          } else {
            const installmentCount = input.installmentCount ?? 1;
            if (!Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > 120) {
              throw new TreasuryError("عدد الأقساط يجب أن يكون رقماً صحيحاً بين 1 و 120", "INVALID_INSTALLMENT_COUNT", 400);
            }
            const startDate = input.loanStartDate ?? txDate;
            if (Number.isNaN(startDate.getTime())) {
              throw new TreasuryError("تاريخ بداية القرض غير صحيح", "INVALID_DATE", 400);
            }
            const installmentData = calculateInstallments(amount, installmentCount, startDate);
            const createdLoan = await tx.employeeLoan.create({
              data: {
                ...(clientRequestId
                  ? { id: idempotentRecordId("loan", input.companyId, clientRequestId) }
                  : {}),
                companyId: input.companyId,
                employeeId: input.employeeId,
                totalAmount: amount,
                installmentCount,
                monthlyAmount: installmentData[0]?.amount ?? amount,
                startDate,
                reason: description,
                status: "DEDUCTING",
                approvedBy: input.createdBy,
                approvedAt: txDate,
                disbursedBy: input.createdBy,
                disbursedAt: txDate,
                disbursementMethod: treasury.type === "BANK" ? "BANK" : "CASH",
                treasuryAccountId: treasury.id,
              },
              select: { id: true },
            });
            await tx.loanInstallment.createMany({
              data: installmentData.map((inst) => ({
                loanId: createdLoan.id,
                installmentNo: inst.installmentNo,
                amount: inst.amount,
                dueDate: inst.dueDate,
                status: inst.status,
              })),
            });
            autoLoanId = createdLoan.id;
          }
        }
      } else if (partyType === "INVESTOR") {
        if (!input.investorId) {
          throw new TreasuryError("يجب تحديد المستثمر", "INVESTOR_REQUIRED", 400);
        }
        const investor = await tx.investor.findUnique({
          where: { id: input.investorId },
          select: { id: true, companyId: true, isActive: true },
        });
        if (!investor) {
          throw new TreasuryError("المستثمر غير موجود", "INVESTOR_NOT_FOUND", 404);
        }
        if (investor.companyId !== input.companyId) {
          throw new TreasuryError("المستثمر لا يتبع الشركة المختارة", "INVESTOR_COMPANY_MISMATCH", 400);
        }
        if (!investor.isActive) {
          throw new TreasuryError("المستثمر غير نشط", "INVESTOR_INACTIVE", 400);
        }
      } else if (
        input.voucherType === "RECEIPT" &&
        (partyType === "MAINTENANCE_CONTRACT" || partyType === "RENTAL")
      ) {
        if (!input.contractId) {
          throw new TreasuryError("يجب تحديد العقد", "CONTRACT_REQUIRED", 400);
        }
        const contract = await tx.contract.findUnique({
          where: { id: input.contractId },
          select: {
            id: true,
            contractNumber: true,
            contractType: true,
            value: true,
            amountPaid: true,
          },
        });
        if (!contract) {
          throw new TreasuryError("العقد غير موجود", "CONTRACT_NOT_FOUND", 404);
        }
        if (
          (partyType === "MAINTENANCE_CONTRACT" && !isMaintenanceContractType(contract.contractType)) ||
          (partyType === "RENTAL" && contract.contractType !== "RENTAL")
        ) {
          throw new TreasuryError("نوع العقد لا يطابق نوع التحصيل المختار", "CONTRACT_TYPE_MISMATCH", 400);
        }

        const remaining = Number(contract.value) - Number(contract.amountPaid);
        if (amount - remaining > 0.005) {
          throw new TreasuryError(
            `المبلغ أكبر من المتبقي على العقد ${contract.contractNumber} (${Math.max(remaining, 0).toFixed(2)})`,
            "CONTRACT_OVERPAYMENT",
            400,
          );
        }

        await tx.contract.update({
          where: { id: contract.id },
          data: { amountPaid: { increment: amount } },
        });
      } else if (input.voucherType === "PAYMENT" && partyType === "EXPENSE") {
        let categoryName = input.expenseCategoryName?.trim() || "مصروفات خزينة";
        let resolvedCategoryId: string | null = null;
        if (!input.expenseCategoryId && input.expenseCategoryName?.trim()) {
          // A voucher that named its category by text left the expense with no
          // category id, so the expenses report — which groups by id — showed it
          // as uncategorised even though the office had chosen a category.
          const byName = await tx.expenseCategory.findFirst({
            where: { companyId: input.companyId, name: input.expenseCategoryName.trim() },
            select: { id: true },
          });
          if (byName) resolvedCategoryId = byName.id;
        }
        if (input.expenseCategoryId) {
          const cat = await tx.expenseCategory.findUnique({
            where: { id: input.expenseCategoryId },
            select: { id: true, name: true, companyId: true },
          });
          if (!cat) {
            throw new TreasuryError("فئة المصروف غير موجودة", "CATEGORY_NOT_FOUND", 404);
          }
          if (cat.companyId !== input.companyId) {
            throw new TreasuryError("فئة المصروف لا تخص الشركة المختارة", "CATEGORY_COMPANY_MISMATCH", 400);
          }
          resolvedCategoryId = cat.id;
          categoryName = cat.name;
        }

        const expense = await tx.expense.create({
          data: {
            companyId: input.companyId,
            treasuryId: treasury.id,
            categoryId: resolvedCategoryId,
            category: categoryName,
            description: `[${voucherNumber}] ${description}`,
            amount,
            paidBy: input.createdBy,
            date: txDate,
          },
        });
        expenseId = expense.id;
      }
    }
  }

  const employeePaymentKind =
    partyType === "EMPLOYEE" ? input.employeePaymentKind ?? "SALARY" : null;
  const linkedAdvanceId =
    partyType === "EMPLOYEE" && employeePaymentKind === "ADVANCE"
      ? autoAdvanceId ?? input.advanceId ?? null
      : null;
  const linkedLoanId =
    partyType === "EMPLOYEE" && employeePaymentKind === "LOAN"
      ? autoLoanId ?? input.loanId ?? null
      : null;
  const linkedContractId =
    partyType === "MAINTENANCE_CONTRACT" || partyType === "RENTAL"
      ? input.contractId ?? null
      : null;

  const createdVoucher = await tx.treasuryTransaction.create({
    data: {
      ...(txId ? { id: txId } : {}),
      voucherNumber,
      companyId: input.companyId,
      treasuryId: treasury.id,
      beneficiaryCompanyId: input.beneficiaryCompanyId ?? null,
      direction: input.direction,
      voucherType: input.voucherType,
      status,
      amount,
      currency: treasury.currency,
      balanceAfter,
      transactionDate: txDate,
      description,
      partyType,
      customerId: partyType === "CUSTOMER" ? input.customerId ?? null : null,
      supplierId: partyType === "SUPPLIER" ? input.supplierId ?? null : null,
      employeeId: partyType === "EMPLOYEE" ? input.employeeId ?? null : null,
      employeePaymentKind,
      advanceId: linkedAdvanceId,
      loanId: linkedLoanId,
      investorId: partyType === "INVESTOR" ? input.investorId ?? null : null,
      contractId: linkedContractId,
      expenseCategoryId: partyType === "EXPENSE" ? input.expenseCategoryId ?? null : null,
      expenseId,
      customerPaymentId,
      supplierPaymentId,
      purchaseOrderId: input.purchaseOrderId ?? null,
      settlementId: input.settlementId ?? null,
      returnTransactionId: input.returnTransactionId ?? null,
      workshopBookId: input.workshopBookId ?? null,
      transferGroupId: input.transferGroupId ?? null,
      reversedTransactionId: input.reversedTransactionId ?? null,
      createdBy: input.createdBy,
      postedBy: status === "POSTED" ? input.createdBy : null,
      postedAt: status === "POSTED" ? new Date() : null,
    },
    include: TREASURY_TX_INCLUDE,
  });

  // Every voucher books itself inside the same transaction, unless the caller
  // already posts its own entry for this document.
  if (status === "POSTED" && input.accounting !== "skip") {
    if ((createdVoucher as { partyType?: string | null }).partyType === "EXPENSE") {
      // An operating expense keeps its own entry path: the expense screen and
      // the voucher delete it through the same reference.
      await syncExpenseJournal(tx, {
        companyId: voucherEffectCompanyId(createdVoucher),
        voucherId: createdVoucher.id,
        date: (createdVoucher as { transactionDate?: Date | string }).transactionDate ?? createdVoucher.createdAt,
        amount: createdVoucher.amount,
        // The voucher's own description already reads «مصروف (إيجار): …»; the
        // prefix turned that into «مصروف — مصروف (إيجار): …» in the journal.
        description: expenseEntryDescription(
          (createdVoucher as { description?: string | null }).description,
          createdVoucher.voucherNumber,
        ),
        cashAccountId: treasury.accountId ?? null,
      });
    } else {
      await postTreasuryVoucherJournal(tx, createdVoucher as never, {
        receivableBefore: customerReceivableBefore ?? undefined,
      });
    }
  }

  return createdVoucher;
}

/**
 * Transfers cash between two treasuries belonging to the SAME company.
 */
/**
 * The journal line for an expense voucher: the voucher's own words, prefixed
 * with «مصروف» only when it does not already say it.
 */
export function expenseEntryDescription(description: string | null | undefined, voucherNumber: string): string {
  const text = (description ?? "").trim() || voucherNumber;
  return /^مصروف/.test(text) ? text : `مصروف — ${text}`;
}

export async function postTreasuryTransfer(
  tx: PrismaTx,
  input: {
    companyId: string;
    fromTreasuryId: string;
    toTreasuryId: string;
    amount: number;
    transactionDate?: Date;
    description?: string;
    createdBy: string;
    allowNegativeOverride?: boolean;
    confirmInsufficientBalance?: boolean;
    insufficientBalanceReason?: string;
  },
) {
  if (input.fromTreasuryId === input.toTreasuryId) {
    throw new TreasuryError("لا يمكن التحويل إلى نفس الخزينة", "SAME_TREASURY_TRANSFER", 400);
  }

  const [fromT, toT] = await Promise.all([
    tx.treasury.findUnique({ where: { id: input.fromTreasuryId }, select: { id: true, name: true, companyId: true } }),
    tx.treasury.findUnique({ where: { id: input.toTreasuryId }, select: { id: true, name: true, companyId: true } }),
  ]);

  if (!fromT || !toT) {
    throw new TreasuryError("إحدى الخزائن غير موجودة", "TREASURY_NOT_FOUND", 404);
  }
  if (
    (fromT.companyId !== null && fromT.companyId !== input.companyId) ||
    (toT.companyId !== null && toT.companyId !== input.companyId)
  ) {
    throw new TreasuryError("التحويل مسموح فقط بين خزائن نفس الشركة أو الخزينة العامة", "CROSS_COMPANY_TRANSFER_FORBIDDEN", 400);
  }

  const transferGroupId = randomUUID();
  const baseDesc = input.description?.trim() || `تحويل من ${fromT.name} إلى ${toT.name}`;

  const outTx = await postTreasuryTransaction(tx, {
    companyId: input.companyId,
    treasuryId: fromT.id,
    direction: "OUT",
    voucherType: "TRANSFER",
    amount: input.amount,
    transactionDate: input.transactionDate,
    description: `${baseDesc} (صادر إلى ${toT.name})`,
    partyType: "OTHER",
    transferGroupId,
    createdBy: input.createdBy,
    skipSideEffects: true,
    allowNegativeOverride: input.allowNegativeOverride,
    confirmInsufficientBalance: input.confirmInsufficientBalance,
    insufficientBalanceReason: input.insufficientBalanceReason,
  });

  const inTx = await postTreasuryTransaction(tx, {
    companyId: input.companyId,
    treasuryId: toT.id,
    direction: "IN",
    voucherType: "TRANSFER",
    amount: input.amount,
    transactionDate: input.transactionDate,
    description: `${baseDesc} (وارد من ${fromT.name})`,
    partyType: "OTHER",
    transferGroupId,
    createdBy: input.createdBy,
    skipSideEffects: true,
  });

  // A transfer inside one company is a move between two of its own boxes, so it
  // is booked once at the transfer and not per leg. A transfer that crosses into
  // the shared (general-manager) treasury is different: the company's cash
  // really leaves or arrives, and the other side is a running account with the
  // general manager. Without this entry the company's box moved and its books
  // did not, and the two drifted by the amount of every funding transfer.
  const fromShared = fromT.companyId === null;
  const toShared = toT.companyId === null;
  if (fromShared !== toShared) {
    await postSharedTreasuryTransferJournal(tx, {
      companyId: input.companyId,
      companyTreasuryId: fromShared ? toT.id : fromT.id,
      direction: fromShared ? "IN" : "OUT",
      amount: input.amount,
      transactionDate: input.transactionDate ?? new Date(),
      voucherNumber: (fromShared ? inTx.voucherNumber : outTx.voucherNumber) ?? "",
      description: baseDesc,
      voucherId: (fromShared ? inTx.id : outTx.id) as string,
    });
  }

  return { outTx, inTx };
}

/**
 * The company side of a transfer with the shared treasury:
 *   company → shared box: Dr 1010 الخزنة الرئيسية المشتركة / Cr cash
 *   shared box → company: Dr cash / Cr 1010 الخزنة الرئيسية المشتركة
 *
 * A transfer moves cash between two boxes, so both lines are cash accounts and
 * no profit line is touched. 1010 is created once per company chart on the first
 * such transfer. 2400 جاري المدير العام stays for money that left for the
 * manager personally, never for a box-to-box transfer.
 */
async function postSharedTreasuryTransferJournal(
  tx: PrismaTx,
  input: {
    companyId: string;
    companyTreasuryId: string;
    direction: "IN" | "OUT";
    amount: number;
    transactionDate: Date;
    voucherNumber: string;
    description: string;
    voucherId: string;
  },
) {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (!(amount > 0)) return;
  const treasury = await tx.treasury.findUnique({
    where: { id: input.companyTreasuryId },
    select: { accountId: true, name: true },
  });
  const linkedAccount = treasury?.accountId;
  let cashAccountId: string | null = typeof linkedAccount === "string" ? linkedAccount : null;
  if (!cashAccountId) {
    const cash = await tx.account.findFirst({
      where: { companyId: input.companyId, code: "1001", isActive: true },
      select: { id: true },
    });
    cashAccountId = cash?.id ?? null;
  }
  // A transfer to the shared box is a move between two cash boxes, not a loan to
  // the owner: the client reads it as «فلوس نقلت من خزنة لخزنة», and the books
  // must say the same. The shared box therefore gets its own cash account in the
  // company's chart (1010 الخزنة الرئيسية المشتركة) so the entry debits one box
  // and credits the other, and no profit line moves. 2400 جاري المدير العام is
  // kept for the one case it describes: money that left for the manager himself.
  const SHARED_BOX_CODE = "1010";
  const SHARED_BOX_NAME = "الخزنة الرئيسية المشتركة";
  let counterAccountId: string | null = null;
  const existing = await tx.account.findFirst({
    where: { companyId: input.companyId, code: SHARED_BOX_CODE },
    select: { id: true },
  });
  if (existing) {
    counterAccountId = existing.id;
  } else {
    const created = await tx.account.create({
      data: {
        companyId: input.companyId,
        code: SHARED_BOX_CODE,
        name: SHARED_BOX_NAME,
        accountType: "ASSET",
        isActive: true,
      },
      select: { id: true },
    });
    counterAccountId = created.id;
  }
  if (!cashAccountId) {
    throw new TreasuryError(
      "مش هنقدر نرحّل التحويل لأن دليل حسابات الشركة ناقص: الخزينة لازم تكون مربوطة بحساب صندوق. اربط الخزينة بحساب من إعدادات المخزون ثم أعد التحويل.",
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }
  const lines =
    input.direction === "IN"
      ? [
          { accountId: cashAccountId, debit: amount, credit: 0 },
          { accountId: counterAccountId, debit: 0, credit: amount },
        ]
      : [
          { accountId: counterAccountId, debit: amount, credit: 0 },
          { accountId: cashAccountId, debit: 0, credit: amount },
        ];
  await postJournalEntry(tx, {
    companyId: input.companyId,
    date: input.transactionDate,
    description: `${input.voucherNumber} — ${input.description}`.trim(),
    referenceType: TREASURY_JE_REF,
    referenceId: input.voucherId,
    lines,
  });
}

/**
 * Reverses a POSTED treasury transaction by creating a counter-entry and
 * reverting any linked operational record (Expense, SupplierPayment, Customer,
 * employee advance/loan disbursement, or contract collection).
 */
/** The order's paid figure is the sum of its payments; taking one back moves it down. */
export async function recomputePurchaseOrderPaid(tx: PrismaTx, purchaseOrderId: string): Promise<void> {
  const [sum, order] = await Promise.all([
    tx.supplierPayment.aggregate({ where: { purchaseOrderId }, _sum: { amount: true } }),
    tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { total: true } }),
  ]);
  if (!order) return;
  const paidAmount = Math.round(Number(sum._sum.amount ?? 0) * 100) / 100;
  const total = Number(order.total ?? 0);
  const paymentStatus = paidAmount <= 0 ? "PENDING" : paidAmount >= total - 0.005 ? "PAID" : "PARTIAL";
  await tx.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { paidAmount, paymentStatus } });
}

async function reverseSingleTreasuryTransaction(
  tx: PrismaTx,
  transactionId: string,
  actorId: string,
  reason?: string,
  prefetchedOriginal?: Awaited<ReturnType<PrismaTx["treasuryTransaction"]["findUnique"]>>,
  skipOwnEntry = false,
) {
  const original =
    prefetchedOriginal ??
    (await tx.treasuryTransaction.findUnique({
      where: { id: transactionId },
    }));
  if (!original) {
    throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
  }
  if (original.isDeleted) {
    throw new TreasuryError("السند ده محذوف بالفعل — مش محتاج عكس. تقدر تشوفه في سجل حركات الخزينة، ولو عايز تسجل حركة جديدة اعمل سند جديد.", "TX_DELETED", 409);
  }
  if (original.reversedTransactionId) {
    throw new TreasuryError("لا يمكن عكس سند عكسي. استخدم السند الأصلي.", "TX_IS_REVERSAL", 409);
  }
  if (original.status !== "POSTED") {
    throw new TreasuryError("يمكن عكس الحركات المرحّلة فقط", "TX_NOT_POSTED", 400);
  }

  const alreadyReversed = await tx.treasuryTransaction.findUnique({
    where: { reversedTransactionId: original.id },
    select: { id: true, voucherNumber: true },
  });
  if (alreadyReversed) {
    throw new TreasuryError(
      `تم عكس هذه الحركة مسبقاً برقم ${alreadyReversed.voucherNumber}`,
      "ALREADY_REVERSED",
      409,
    );
  }

  const counterDirection: TreasuryTxDirection = original.direction === "IN" ? "OUT" : "IN";
  const counterVoucherType: TreasuryVoucherType =
    original.voucherType === "RECEIPT"
      ? "PAYMENT"
      : original.voucherType === "PAYMENT"
        ? "RECEIPT"
        : "TRANSFER";

  const reversalDesc = reason?.trim()
    ? `عكس إذن ${original.voucherNumber}: ${reason.trim()}`
    : `عكس إذن ${original.voucherNumber}`;

  // Revert linked operational records cleanly
  if (original.expenseId) {
    await tx.expense.deleteMany({ where: { id: original.expenseId } });
  }
  if (original.supplierPaymentId) {
    // The order keeps its own paid figure, so removing the payment has to move
    // it back: otherwise the ledger says nothing is paid while the order still
    // reads PARTIAL with the old amount.
    const paidOrder = await tx.supplierPayment.findUnique({
      where: { id: original.supplierPaymentId },
      select: { purchaseOrderId: true },
    });
    await tx.supplierPayment.deleteMany({ where: { id: original.supplierPaymentId } });
    if (paidOrder?.purchaseOrderId) await recomputePurchaseOrderPaid(tx, paidOrder.purchaseOrderId);
  }
  if (original.customerPaymentId && original.customerId) {
    await tx.customerPayment.deleteMany({ where: { id: original.customerPaymentId } });
    await undistributeCustomerPaymentFromOrders(tx, original.customerId, original.companyId, original.amount);
    // «آخر دفعة» is a stamp the collector reads to follow up; a reversed payment
    // must not leave its date behind. Same expression the delete path uses.
    const latestPayment = await tx.customerPayment.findFirst({
      where: { customerId: original.customerId },
      orderBy: { paymentDate: "desc" },
      select: { paymentDate: true },
    });
    await tx.customer.update({
      where: { id: original.customerId },
      data: { remainingDebt: { increment: original.amount }, lastPaymentDate: latestPayment?.paymentDate ?? null },
    });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: original.customerId, companyId: voucherEffectCompanyId(original) } },
      update: { balance: { increment: original.amount } },
      create: { customerId: original.customerId, companyId: voucherEffectCompanyId(original), balance: original.amount },
    });
  } else if (original.voucherType === "PAYMENT" && original.partyType === "CUSTOMER" && original.customerId) {
    await tx.customer.update({
      where: { id: original.customerId },
      data: { remainingDebt: { decrement: original.amount } },
    });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: original.customerId, companyId: voucherEffectCompanyId(original) } },
      update: { balance: { decrement: original.amount } },
      create: { customerId: original.customerId, companyId: voucherEffectCompanyId(original), balance: -original.amount },
    });
  }

  if (original.advanceId && original.employeePaymentKind === "ADVANCE") {
    const advance = await tx.employeeAdvance.findUnique({
      where: { id: original.advanceId },
      select: { id: true, status: true, payrollItemId: true, reason: true },
    });
    if (original.voucherType === "PAYMENT") {
      if (advance && (advance.status === "COMPLETED" || advance.payrollItemId)) {
        throw new TreasuryError(
          "لا يمكن عكس صرف سلفة تم سدادها أو خصمها في كشف الرواتب",
          "ADVANCE_ALREADY_SETTLED",
          409,
        );
      }
      await tx.employeeAdvance.update({
        where: { id: original.advanceId },
        data: {
          status: "REJECTED",
          disbursedBy: null,
          disbursedAt: null,
          disbursementMethod: null,
          treasuryAccountId: null,
          ...(reason?.trim() && advance
            ? { reason: `${advance.reason} [ملغاة: ${reason.trim()}]` }
            : {}),
        },
      });
      await (tx as unknown as { employeeAdvanceSchedule?: { deleteMany: (args: unknown) => Promise<unknown> } }).employeeAdvanceSchedule?.deleteMany({
        where: { advanceId: original.advanceId, status: "PENDING" },
      });
    } else if (original.voucherType === "RECEIPT") {
      if (advance?.payrollItemId) {
        throw new TreasuryError(
          "لا يمكن عكس سداد سلفة مخصومة ضمن كشف رواتب مقفل",
          "ADVANCE_ALREADY_SETTLED",
          409,
        );
      }
      await tx.employeeAdvance.update({
        where: { id: original.advanceId },
        data: {
          status: "APPROVED",
          ...(reason?.trim() && advance
            ? { reason: `${advance.reason} [عكس سداد: ${reason.trim()}]` }
            : {}),
        },
      });
    }
  }

  if (original.loanId && original.employeePaymentKind === "LOAN") {
    if (original.voucherType === "RECEIPT") {
      throw new TreasuryError(
        "لا يمكن عكس سند سداد قرض مباشرة من الخزينة للحفاظ على سلامة جدول الأقساط",
        "LOAN_REPAYMENT_REVERSAL_BLOCKED",
        409,
      );
    }
    const paidInstallments =
      typeof tx.loanInstallment?.count === "function"
        ? await tx.loanInstallment.count({
            where: { loanId: original.loanId, status: "PAID" },
          })
        : 0;
    if (paidInstallments > 0) {
      throw new TreasuryError(
        "لا يمكن عكس صرف قرض تم سداد أو خصم أحد أقساطه",
        "LOAN_HAS_PAID_INSTALLMENTS",
        409,
      );
    }
    await tx.employeeLoan.update({
      where: { id: original.loanId },
      data: {
        status: "REJECTED",
        disbursedBy: null,
        disbursedAt: null,
        disbursementMethod: null,
        treasuryAccountId: null,
      },
    });
  }

  if (
    original.contractId &&
    original.voucherType === "RECEIPT" &&
    (original.partyType === "MAINTENANCE_CONTRACT" || original.partyType === "RENTAL")
  ) {
    await tx.contract.update({
      where: { id: original.contractId },
      data: { amountPaid: { decrement: original.amount } },
    });
  }

  const rev = await postTreasuryTransaction(tx, {
    companyId: voucherEffectCompanyId(original),
    treasuryId: original.treasuryId,
    direction: counterDirection,
    voucherType: counterVoucherType,
    amount: original.amount,
    transactionDate: new Date(),
    description: reversalDesc,
    partyType: original.partyType,
    customerId: original.customerId,
    supplierId: original.supplierId,
    employeeId: original.employeeId,
    employeePaymentKind: original.employeePaymentKind,
    advanceId: original.advanceId,
    loanId: original.loanId,
    investorId: original.investorId,
    contractId: original.contractId,
    expenseCategoryId: original.expenseCategoryId,
    reversedTransactionId: original.id,
    createdBy: actorId,
    skipSideEffects: true,
    allowNegativeOverride: true,
    accounting: skipOwnEntry ? "skip" : "post",
  });
  await recomputeTreasuryBalanceAfter(tx, original.treasuryId);
  return rev;
}

export async function reverseTreasuryTransaction(
  tx: PrismaTx,
  transactionId: string,
  actorId: string,
  reason?: string,
  options: { skipOwnEntry?: boolean } = {},
) {
  const original = await tx.treasuryTransaction.findUnique({
    where: { id: transactionId },
  });
  if (!original) {
    throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
  }
  // Reversing an expense voucher removes its entry; the reversal itself is a
  // treasury movement, not a second expense.
  const expenseVoucher = Boolean(
    (original as { expenseId?: string | null }).expenseId ||
      (original.voucherType === "PAYMENT" && (original as { partyType?: string | null }).partyType === "EXPENSE"),
  );
  // A journal entry is never deleted, here or anywhere else: a correction is a
  // new entry carrying its reason, and the entry it corrects stays in the
  // ledger. Reversing the voucher therefore closes out what the document posted
  // with a reversal entry, and the reversal voucher below posts no mirror of its
  // own — the close-out already did it.
  let closedOut = false;
  if (expenseVoucher) {
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: [EXPENSE_JE_REF],
      referenceId: original.id,
      companyId: original.companyId ?? "",
      reason: reason?.trim() || `عكس سند مصروف ${original.voucherNumber}`,
      reversalReferenceType: "EXPENSE_VOUCHER_REVERSAL",
    })) || closedOut;
  }
  // Reversing a customer collection takes the collection's own entry out of the
  // net: the cash went back out, so the debit to the treasury and the credit to
  // the receivable come off the balances with it.
  const collectionPaymentId = (original as { customerPaymentId?: string | null }).customerPaymentId;
  if (collectionPaymentId) {
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: ["CUSTOMER_PAYMENT"],
      referenceId: collectionPaymentId,
      companyId: original.companyId ?? "",
      reason: reason?.trim() || `عكس تحصيل من عميل ${original.voucherNumber}`,
      reversalReferenceType: "CUSTOMER_PAYMENT_REVERSAL",
    })) || closedOut;
  }
  // A supplier payment carries its own entry; reversing the voucher closes it
  // out, so the payable comes back while the ledger keeps the entry and its
  // reversal side by side.
  const supplierPaymentId = (original as { supplierPaymentId?: string | null }).supplierPaymentId;
  if (supplierPaymentId) {
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: ["SUPPLIER_PAYMENT"],
      referenceId: supplierPaymentId,
      companyId: original.companyId ?? "",
      reason: reason?.trim() || `عكس دفعة مورد ${original.voucherNumber}`,
      reversalReferenceType: "SUPPLIER_PAYMENT_REVERSAL",
    })) || closedOut;
  }
  // Closing a workshop day hands the workshop cash to the company treasury with
  // its own entry keyed WORKSHOP_HANDOVER (referenceId = the day book), and the
  // voucher posts no entry of its own. Reversing the voucher therefore has to
  // close that handover entry out, or the treasury drops 60 while the ledger
  // keeps 60 of cash that is no longer there.
  const workshopBookId = (original as { workshopBookId?: string | null }).workshopBookId;
  if (workshopBookId) {
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: ["WORKSHOP_HANDOVER"],
      referenceId: workshopBookId,
      companyId: original.companyId ?? "",
      reason: reason?.trim() || `عكس تسليم يوم الورشة ${original.voucherNumber}`,
      reversalReferenceType: "WORKSHOP_HANDOVER_REVERSAL",
    })) || closedOut;
  }
  // The reversal voucher posts a mirror entry only when the original's entry
  // is still in the ledger. Posting both is what made a 500 payment come back as
  // 1,000 of cash; posting neither is what left the books 500 below the treasury
  // when a supplier-payment voucher raised straight from the treasury screen was
  // reversed, because that voucher's entry is keyed TREASURY_TX and none of the
  // link-field deletions above touched it. So the decision is what the ledger
  // still holds for this voucher, not which link fields are set on it.
  const remainingOwnEntry = await tx.journalEntry.count({
    where: {
      OR: [
        { referenceType: "TREASURY_TX", referenceId: original.id },
        ...(collectionPaymentId ? [{ referenceType: "CUSTOMER_PAYMENT", referenceId: collectionPaymentId }] : []),
        ...(supplierPaymentId ? [{ referenceType: "SUPPLIER_PAYMENT", referenceId: supplierPaymentId }] : []),
        ...(expenseVoucher ? [{ referenceType: EXPENSE_JE_REF, referenceId: original.id }] : []),
      ],
    },
  });
  // A collection against a cash invoice has no entry of its own: the cash was
  // booked inside the invoice's entry. Reversing that voucher on its own is
  // wrong whichever way it is done — with a mirror it invents a receivable the
  // invoice never had (1100 ends 300 in debit while the cash comes back twice),
  // and without one the cash account stops following the treasury. The two
  // moves belong to the invoice, so the voucher refuses and points at it. The
  // invoice's own delete reverses the entry, the receipt and the stock together.
  const cashInvoiceCollection =
    original.voucherType === "RECEIPT" && original.partyType === "CUSTOMER" && !collectionPaymentId;
  // Only a standalone reversal is refused. The invoice's own delete and edit
  // reverse this voucher as part of reversing the invoice, and that path is the
  // one that keeps the cash, the receivable and the revenue together.
  if (cashInvoiceCollection && remainingOwnEntry === 0 && options.skipOwnEntry !== true) {
    throw new TreasuryError(
      "السند ده تحصيل فاتورة بيع نقدي: الفلوس اترحّلت مع قيد الفاتورة نفسها، فمينفعش يتعكس لوحده. عكس التحصيل بيحصل مع الفاتورة: احذف الفاتورة (أو عدّلها) من شاشة المبيعات، وهنعكس التحصيل والمخزون والقيد مع بعض في خطوة واحدة.",
      "CASH_INVOICE_COLLECTION_REVERSAL",
      409,
    );
  }
  // The reversal voucher posts a mirror entry only when nothing else has
  // cancelled the original: a close-out above already posted that mirror, and
  // posting a second one doubled the expense when this was first written.
  // A caller that is already reversing the document's own entry (deleting or
  // editing a sales invoice reverses the invoice entry, cash leg included) says
  // so, and this voucher posts no mirror: two reversals of the same cash is
  // what left 1100 at 750 while the box and the customer both read zero.
  const ownEntryRemoved = options.skipOwnEntry === true || closedOut || (remainingOwnEntry === 0 && !cashInvoiceCollection);
  if (original.transferGroupId && typeof tx.treasuryTransaction.findMany === "function") {
    const legs = await tx.treasuryTransaction.findMany({
      where: {
        transferGroupId: original.transferGroupId,
        isDeleted: false,
        reversedTransactionId: null,
      },
      orderBy: { createdAt: "asc" },
    });
    if (legs.length > 1) {
      // A transfer inside one company carries no entries, so neither leg posts a
      // reversal entry. A transfer with the shared treasury carries exactly one,
      // on the company leg, so only that leg posts its mirror — otherwise the
      // reversal would post an entry the original never had.
      const legTreasuries = await tx.treasury.findMany({
        where: { id: { in: Array.from(new Set(legs.map((leg) => leg.treasuryId))) } },
        select: { id: true, companyId: true },
      });
      const postsPerCompanyLeg = legTreasuries.filter((t) => t.companyId === null).length === 1;
      let requestedReversal: Awaited<ReturnType<typeof reverseSingleTreasuryTransaction>> | null = null;
      for (const leg of legs) {
        const legTreasury = legTreasuries.find((t) => t.id === leg.treasuryId);
        const skipLeg = postsPerCompanyLeg ? legTreasury?.companyId === null : true;
        const rev = await reverseSingleTreasuryTransaction(tx, leg.id, actorId, reason, undefined, skipLeg);
        // A transfer voucher never posts its own entry (it is booked once at the
        // transfer), so the reversal has to mirror the one entry the transfer
        // did post: the company side of a transfer with the shared treasury.
        if (postsPerCompanyLeg && !skipLeg && leg.companyId) {
          await postSharedTreasuryTransferJournal(tx, {
            companyId: leg.companyId,
            companyTreasuryId: leg.treasuryId,
            direction: leg.direction === "IN" ? "OUT" : "IN",
            amount: leg.amount,
            transactionDate: (rev as { transactionDate?: Date }).transactionDate ?? new Date(),
            voucherNumber: (rev as { voucherNumber?: string }).voucherNumber ?? "",
            description: `عكس ${leg.voucherNumber ?? ""}`.trim(),
            voucherId: (rev as { id: string }).id,
          });
        }
        if (leg.id === transactionId) requestedReversal = rev;
      }
      if (requestedReversal) return requestedReversal;
    }
  }
  return reverseSingleTreasuryTransaction(tx, transactionId, actorId, reason, original, ownEntryRemoved);
}



export type TreasuryAuditAction = "EDIT" | "DELETE" | "REVERSE";

export async function writeTreasuryAudit(
  tx: PrismaTx,
  data: {
    transactionId: string;
    companyId: string;
    action: TreasuryAuditAction;
    actorId: string;
    reason?: string | null;
    oldValues?: unknown;
    newValues?: unknown;
    clientRequestId?: string | null;
  },
) {
  await (tx as unknown as { treasuryTransactionAudit: { create: (args: unknown) => Promise<unknown> } }).treasuryTransactionAudit.create({
    data: {
      transactionId: data.transactionId,
      companyId: data.companyId,
      action: data.action,
      actorId: data.actorId,
      reason: data.reason ?? null,
      oldValues: data.oldValues ?? null,
      newValues: data.newValues ?? null,
      ...(data.clientRequestId ? { clientRequestId: data.clientRequestId } : {}),
    },
  });
}

export async function recomputeTreasuryBalanceAfter(tx: PrismaTx, treasuryId: string) {
  if (typeof tx.treasuryTransaction.findMany !== "function") return;
  const treasury = await tx.treasury.findUnique({
    where: { id: treasuryId },
    select: { id: true, openingBalance: true },
  });
  if (!treasury) return;
  const rows = await tx.treasuryTransaction.findMany({
    where: { treasuryId, status: "POSTED", isDeleted: false },
    select: { id: true, direction: true, amount: true, balanceAfter: true },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }],
  });
  if (!Array.isArray(rows)) return;
  let running = Number(treasury.openingBalance ?? 0);
  for (const row of rows) {
    const delta = row.direction === "IN" ? Number(row.amount) : -Number(row.amount);
    running = Math.round((running + delta) * 100) / 100;
    if (row.balanceAfter !== running) {
      await tx.treasuryTransaction.update({
        where: { id: row.id },
        data: { balanceAfter: running },
      });
    }
  }
}

async function lockTreasuryTransaction(tx: PrismaTx, transactionId: string) {
  try {
    if (typeof tx.$queryRaw === "function") {
      await tx.$queryRaw`SELECT "id" FROM public."TreasuryTransaction" WHERE "id" = ${transactionId} FOR UPDATE`;
    }
  } catch {
    // The row-lock is a safety measure for concurrent edits; legacy/test clients may not support it.
  }
}

function assertTreasuryTxMutable(
  txRow: { isDeleted?: boolean; status?: string; reversedTransactionId?: string | null } | null,
  action: "تعديل" | "حذف",
): asserts txRow is { isDeleted?: boolean; status?: string; reversedTransactionId?: string | null } {
  if (!txRow) throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
  if (txRow.isDeleted) throw new TreasuryError(`لا يمكن ${action} حركة محذوفة`, "TX_DELETED", 409);
  if (txRow.status === "CANCELLED") throw new TreasuryError(`لا يمكن ${action} حركة ملغاة`, "TX_CANCELLED", 409);
  if (txRow.reversedTransactionId) throw new TreasuryError(`لا يمكن ${action} سند عكسي. استخدم السند الأصلي للتعديل.`, "TX_IS_REVERSAL", 409);
}

async function assertNotReversed(tx: PrismaTx, txId: string, action: "تعديل" | "حذف") {
  const rev = await tx.treasuryTransaction.findUnique({ where: { reversedTransactionId: txId }, select: { id: true, voucherNumber: true } });
  if (rev) throw new TreasuryError(`لا يمكن ${action} حركة تم عكسها مسبقاً (رقم العكس: ${rev.voucherNumber}). استخدم السند العكسي أو أنشئ سنداً جديداً.`, "ALREADY_REVERSED", 409);
}

async function assertTreasuryTxNotProcessed(tx: PrismaTx, txRow: { advanceId?: string | null; loanId?: string | null; transactionDate?: Date | string | null; companyId: string | null }, action: "تعديل" | "حذف") {
  // advance deducted in payroll
  if (txRow.advanceId) {
    const adv = await tx.employeeAdvance.findUnique({ where: { id: txRow.advanceId }, select: { id: true, payrollItemId: true, status: true } });
    if (adv?.payrollItemId || adv?.status === "COMPLETED") {
      throw new TreasuryError(`لا يمكن ${action} حركة سلفة تم خصمها أو سدادها في الرواتب. البديل الصحيح: إلغاء السلفة من شاشة السلف/الرواتب أو إنشاء حركة جديدة.`, "ADVANCE_SETTLED", 409);
    }
  }
  // loan deducted in payroll / installments paid
  if (txRow.loanId) {
    const paid = await tx.loanInstallment.count({ where: { loanId: txRow.loanId, status: "PAID" } }).catch(() => 0);
    if (paid > 0) {
      throw new TreasuryError(`لا يمكن ${action} حركة قرض تم صرف قسط أو أكثر منه. البديل الصحيح: تسوية القرض من شاشة القروض أو إنشاء سند جديد.`, "LOAN_SETTLED", 409);
    }
  }
  // closed period - best effort: check PayrollPeriod LOCKED covering date
  try {
    const date = txRow.transactionDate ? new Date(txRow.transactionDate) : null;
    // A voucher on the shared treasury carries no company, and PayrollPeriod.companyId
    // is required: querying it with null threw a Prisma validation error, the catch
    // below swallowed it, and the lock guard never ran on any treasury edit or delete.
    if (date && txRow.companyId) {
      const locked = await (tx as unknown as { payrollPeriod: { findFirst: (args: unknown) => Promise<unknown> } }).payrollPeriod.findFirst({
        where: {
          companyId: txRow.companyId,
          startDate: { lte: date },
          endDate: { gte: date },
          // The relation is PayrollRun (one period has many runs). It was written
          // PayrollRuns, which Prisma rejects as an unknown argument, so the guard
          // silently never matched and a locked period could be edited from treasury.
          PayrollRun: { some: { status: "LOCKED" } },
        },
        select: { id: true },
      });
      if (locked) throw new TreasuryError(`لا يمكن ${action} حركة داخل فترة رواتب مقفلة. البديل الصحيح: استخدم سنداً تصحيحياً في الفترة المفتوحة.`, "PERIOD_LOCKED", 409);
    }
  } catch (e: unknown) {
    if (e instanceof TreasuryError) throw e;
  }
}

/**
 * A movement inside a payroll period that carries a locked run may not be
 * edited or deleted, whichever screen asks. Exported so the payment editors,
 * which reverse and repost a voucher rather than updating it in place, apply
 * the same rule as the treasury screen itself.
 */
export async function assertTreasuryMovementPeriodOpen(
  tx: PrismaTx,
  transactionId: string,
  action: "تعديل" | "حذف",
) {
  const row = await tx.treasuryTransaction.findUnique({
    where: { id: transactionId },
    select: { id: true, advanceId: true, loanId: true, transactionDate: true, companyId: true },
  });
  if (!row) throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
  await assertTreasuryTxNotProcessed(tx, row, action);
}

async function undoTreasuryTransactionEffects(tx: PrismaTx, original: { expenseId?: string | null; supplierPaymentId?: string | null; customerPaymentId?: string | null; customerId?: string | null; companyId: string | null; amount: number; voucherType: string; partyType: string; advanceId?: string | null; employeePaymentKind?: string | null; loanId?: string | null; contractId?: string | null; settlementId?: string | null; purchaseOrderId?: string | null }) {
  // mirror reverseTreasuryTransaction side-effect undo, but no counter voucher
  if (original.expenseId) {
    await tx.expense.deleteMany({ where: { id: original.expenseId } });
  }
  if (original.supplierPaymentId) {
    // The order keeps its own paid figure, so removing the payment has to move
    // it back: otherwise the ledger says nothing is paid while the order still
    // reads PARTIAL with the old amount.
    const paidOrder = await tx.supplierPayment.findUnique({
      where: { id: original.supplierPaymentId },
      select: { purchaseOrderId: true },
    });
    await tx.supplierPayment.deleteMany({ where: { id: original.supplierPaymentId } });
    if (paidOrder?.purchaseOrderId) await recomputePurchaseOrderPaid(tx, paidOrder.purchaseOrderId);
  }
  if (original.customerPaymentId && original.customerId) {
    await tx.customerPayment.deleteMany({ where: { id: original.customerPaymentId } });
    await undistributeCustomerPaymentFromOrders(tx, original.customerId, original.companyId, original.amount);
    const latestPayment = await tx.customerPayment.findFirst({
      where: { customerId: original.customerId },
      orderBy: { paymentDate: "desc" },
      select: { paymentDate: true },
    });
    await tx.customer.update({
      where: { id: original.customerId },
      data: { remainingDebt: { increment: original.amount }, lastPaymentDate: latestPayment?.paymentDate ?? null },
    });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: original.customerId, companyId: voucherEffectCompanyId(original) } },
      update: { balance: { increment: original.amount } },
      create: { customerId: original.customerId, companyId: voucherEffectCompanyId(original), balance: original.amount },
    });
  } else if (original.voucherType === "PAYMENT" && original.partyType === "CUSTOMER" && original.customerId) {
    await tx.customer.update({ where: { id: original.customerId }, data: { remainingDebt: { decrement: original.amount } } });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: original.customerId, companyId: voucherEffectCompanyId(original) } },
      update: { balance: { decrement: original.amount } },
      create: { customerId: original.customerId, companyId: voucherEffectCompanyId(original), balance: -original.amount },
    });
  }

  if (original.advanceId && original.employeePaymentKind === "ADVANCE") {
    const advance = await tx.employeeAdvance.findUnique({ where: { id: original.advanceId }, select: { id: true, status: true, payrollItemId: true, reason: true } });
    if (original.voucherType === "PAYMENT") {
      if (advance && (advance.status === "COMPLETED" || advance.payrollItemId)) {
        throw new TreasuryError("لا يمكن حذف/تعديل سلفة تم خصمها أو سدادها في الرواتب. البديل الصحيح: إلغاء السلفة من شاشة السلف.", "ADVANCE_ALREADY_SETTLED", 409);
      }
      await tx.employeeAdvance.update({ where: { id: original.advanceId }, data: { status: "REJECTED", disbursedBy: null, disbursedAt: null, disbursementMethod: null, treasuryAccountId: null } });
      await (tx as unknown as { employeeAdvanceSchedule: { deleteMany: (args: unknown) => Promise<unknown> } }).employeeAdvanceSchedule.deleteMany({ where: { advanceId: original.advanceId, status: "PENDING" } });
    } else if (original.voucherType === "RECEIPT") {
      if (advance?.payrollItemId) throw new TreasuryError("لا يمكن حذف/تعديل سداد سلفة تم خصمها في كشف رواتب. البديل الصحيح: استخدم سنداً تصحيحياً.", "ADVANCE_ALREADY_SETTLED", 409);
      await tx.employeeAdvance.update({ where: { id: original.advanceId }, data: { status: "APPROVED" } });
    }
  }

  if (original.loanId && original.employeePaymentKind === "LOAN") {
    if (original.voucherType === "RECEIPT") {
      throw new TreasuryError("لا يمكن حذف/تعديل سند سداد قرض مباشرة من الخزينة. البديل الصحيح: استخدم شاشة القروض أو أنشئ سنداً تصحيحياً.", "LOAN_REPAYMENT_REVERSAL_BLOCKED", 409);
    }
    const paidInstallments = await tx.loanInstallment.count({ where: { loanId: original.loanId, status: "PAID" } }).catch(() => 0);
    if (paidInstallments > 0) throw new TreasuryError("لا يمكن حذف/تعديل قرض تم صرف أحد أقساطه. البديل الصحيح: استخدم شاشة القروض.", "LOAN_HAS_PAID_INSTALLMENTS", 409);
    await tx.employeeLoan.update({ where: { id: original.loanId }, data: { status: "REJECTED", disbursedBy: null, disbursedAt: null, disbursementMethod: null, treasuryAccountId: null } });
  }

  if (original.contractId && original.voucherType === "RECEIPT" && (original.partyType === "MAINTENANCE_CONTRACT" || original.partyType === "RENTAL")) {
    await tx.contract.update({ where: { id: original.contractId }, data: { amountPaid: { decrement: original.amount } } });
  }
}

async function adjustTreasuryBalanceForRemovedPostedTx(
  tx: PrismaTx,
  txRow: { status: string; treasuryId: string; direction: string; amount: number; voucherNumber?: string | null },
) {
  if (txRow.status !== "POSTED") return;
  const treasury = await tx.treasury.findUnique({ where: { id: txRow.treasuryId } });
  if (!treasury) return;
  const delta = txRow.direction === "IN" ? -Number(txRow.amount) : Number(txRow.amount);
  const next = Math.round((Number(treasury.currentBalance) + delta) * 100) / 100;
  // Removing a receipt that another document already compensated takes the money
  // in without taking its compensation out, and the box ends up below zero: a
  // real case had a receipt reversed automatically when its invoice was deleted,
  // and the receipt was then deleted too, leaving the treasury at -500. A delete
  // that would do that is refused, and the message says what to do instead.
  const balance = Math.round(Number(treasury.currentBalance) * 100) / 100;
  // Refused only when the delete pushes the box further below zero. A box that
  // is already negative must still be able to lose a reversal, which moves it
  // back up.
  if (next < -0.005 && next < balance) {
    throw new TreasuryError(
      `حذف السند ده هيخلّي رصيد الخزينة ${next.toFixed(2)} ج.م (الرصيد الحالي ${balance.toFixed(2)}). ` +
        `ده بيحصل لو السند اتولد عنه سند تعويضي في مستند تاني — اعكس الحركة بدل حذفها، أو راجع حركات الخزينة المرتبطة بالمستند الأول.`,
      "TREASURY_BALANCE_NEGATIVE",
      409,
    );
  }
  await tx.treasury.update({ where: { id: treasury.id }, data: { currentBalance: next } });
}

/**
 * A reversal whose original voucher is already deleted.
 *
 * There is no pair left to take with it, so it has to go on its own. Its own
 * effect is still counted in the treasury balance, so removing the row has to
 * put that effect back; a reversal carries no operational side effects of its
 * own, because the original's were already undone when it was reversed.
 *
 * Before this existed the row could never be deleted at all: the pair path
 * found the deleted original and refused with «لا يمكن حذف حركة محذوفة», which
 * left it in the ledger forever.
 */
async function softDeleteOrphanReversal(
  tx: PrismaTx,
  row: { id: string; treasuryId: string; companyId: string | null; amount: number; direction: string; status: string; description: string | null },
  actorId: string,
  reason: string,
) {
  await lockTreasuryTransaction(tx, row.id);
  const fresh = await tx.treasuryTransaction.findUnique({ where: { id: row.id } });
  if (!fresh) throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
  if (fresh.isDeleted) throw new TreasuryError("السند ده معكوس أو محذوف بالفعل ومحفوظ في سجل الخزينة للمراجعة — مفيش حاجة محتاجة حذف. تقدر تشوف السند العكسي في سجل حركات الخزينة، ولو عايز تسجل حركة جديدة اعمل سند جديد.", "TX_DELETED", 409);
  if (fresh.status === "CANCELLED") throw new TreasuryError("لا يمكن حذف حركة ملغاة", "TX_CANCELLED", 409);
  if (fresh.reversedTransactionId) {
    const pairOriginal = await tx.treasuryTransaction.findUnique({ where: { id: fresh.reversedTransactionId } });
    if (pairOriginal && !pairOriginal.isDeleted) {
      throw new TreasuryError(
        `هذا سند عكسي وسنده الأصلي ${pairOriginal.voucherNumber ?? ""} ما زال موجوداً، فيُحذف الاثنان معاً من السند الأصلي.`.trim(),
        "REVERSAL_PAIR_STILL_LIVE",
        409,
      );
    }
  }

  await adjustTreasuryBalanceForRemovedPostedTx(tx, fresh);
  const updated = await tx.treasuryTransaction.update({
    where: { id: fresh.id },
    data: {
      isDeleted: true,
      deletedAt: new Date(),
      deletedBy: actorId,
      deleteReason: reason,
      status: "CANCELLED",
    },
  });
  await recomputeTreasuryBalanceAfter(tx, fresh.treasuryId);
  await writeTreasuryAudit(tx, {
    transactionId: fresh.id,
    companyId: voucherEffectCompanyId(fresh),
    action: "DELETE",
    actorId,
    reason,
    oldValues: {
      status: fresh.status,
      amount: fresh.amount,
      treasuryId: fresh.treasuryId,
      direction: fresh.direction,
      description: fresh.description,
      deletedAs: "ORPHAN_REVERSAL",
    },
    newValues: { status: "CANCELLED", isDeleted: true },
  });
  return updated;
}

async function softDeleteSingleTreasuryTransaction(
  tx: PrismaTx,
  transactionId: string,
  actorId: string,
  reason: string,
) {
  await lockTreasuryTransaction(tx, transactionId);
  const original = await tx.treasuryTransaction.findUnique({ where: { id: transactionId } });
  assertTreasuryTxMutable(original, "حذف");
  // A payroll payout belongs to its sheet. Deleting the voucher left the run
  // marked «مصروف» with no voucher to reverse, so it could not be cancelled,
  // deleted or paid again. The sheet is cancelled (or reversed) first; the
  // voucher is never removed from under it.
  if ((original as { payrollRunId?: string | null }).payrollRunId) {
    throw new TreasuryError(
      `السند ${original.voucherNumber} هو سند صرف كشف رواتب. مش بيتحذف — الغِ الكشف من شاشة الرواتب (أو اعمل سند عكسي) عشان الصرف يترجع بالطريقة الصح.`,
      "PAYROLL_PAYOUT_VOUCHER",
      409,
    );
  }
  await assertNotReversed(tx, transactionId, "حذف");
  await assertTreasuryTxNotProcessed(tx, original, "حذف");

  await undoTreasuryTransactionEffects(tx, original);
  await adjustTreasuryBalanceForRemovedPostedTx(tx, original);
  // A voucher raised straight from the treasury screen carries its entry keyed
  // to its own id. Deleting the voucher closes that entry out with a reversal
  // that says why — nothing is erased, so the ledger keeps the voucher's story
  // and still nets to zero once the voucher is gone.
  await closeOutJournalEntries(tx as never, {
    referenceTypes: [TREASURY_JE_REF, "TREASURY_TX_REVERSAL"],
    referenceId: transactionId,
    companyId: voucherEffectCompanyId(original),
    // The ledger entry says what it is, not why somebody clicked delete: the
    // operator's wording belongs in the voucher's audit trail (written below),
    // not in the official journal.
    reason: `عكس قيد حذف السند ${original.voucherNumber}`,
    reversalReferenceType: "TREASURY_TX_DELETE_REVERSAL",
  });

  const updated = await tx.treasuryTransaction.update({
    where: { id: transactionId },
    data: {
      isDeleted: true,
      deletedAt: new Date(),
      deletedBy: actorId,
      deleteReason: reason,
      status: "CANCELLED",
    },
  });
  await recomputeTreasuryBalanceAfter(tx, original.treasuryId);
  await writeTreasuryAudit(tx, {
    transactionId,
    companyId: voucherEffectCompanyId(original),
    action: "DELETE",
    actorId,
    reason,
    oldValues: { status: original.status, amount: original.amount, treasuryId: original.treasuryId, direction: original.direction, description: original.description },
    newValues: { status: "CANCELLED", isDeleted: true },
  });
  return updated;
}

/**
 * A reversal and the voucher it undoes are one unit that nets to zero.
 * Deleting the pair leaves every balance exactly where it was, so it is safe
 * even though each half is individually immutable. Without this, a voucher
 * that had been reversed once could never be removed, and any supplier,
 * customer or product it pointed at stayed undeletable forever.
 */
async function softDeleteReversalPair(
  tx: PrismaTx,
  first: { id: string; treasuryId: string; companyId: string | null; amount: number; direction: string; status: string; voucherNumber: string | null; description: string | null },
  second: { id: string; treasuryId: string; companyId: string | null; amount: number; direction: string; status: string; voucherNumber: string | null; description: string | null },
  actorId: string,
  reason: string,
) {
  const netsToZero =
    Math.abs(Number(first.amount) - Number(second.amount)) < 0.005 && first.direction !== second.direction;
  if (!netsToZero) {
    throw new TreasuryError(
      "السند الأصلي والسند العكسي غير متطابقين في المبلغ أو الاتجاه، فلا يمكن حذفهما كوحدة واحدة.",
      "REVERSAL_PAIR_MISMATCH",
      409,
    );
  }
  if (first.treasuryId !== second.treasuryId) {
    // A reversal is always written in the same treasury as the voucher it
    // undoes. If a pair ever spans two treasuries, removing it would move both
    // stored balances, so refuse instead of guessing.
    throw new TreasuryError(
      "السند الأصلي والسند العكسي في خزينتين مختلفتين، فلا يمكن حذفهما كوحدة واحدة. احذف كل سند من شاشته.",
      "REVERSAL_PAIR_SPLIT_TREASURY",
      409,
    );
  }
  for (const row of [first, second]) {
    await lockTreasuryTransaction(tx, row.id);
    const fresh = await tx.treasuryTransaction.findUnique({ where: { id: row.id } });
    if (!fresh || fresh.isDeleted) {
      throw new TreasuryError("السند ده معكوس أو محذوف بالفعل ومحفوظ في سجل الخزينة للمراجعة — مفيش حاجة محتاجة حذف. تقدر تشوف السند العكسي في سجل حركات الخزينة، ولو عايز تسجل حركة جديدة اعمل سند جديد.", "TX_DELETED", 409);
    }
    await tx.treasuryTransaction.update({
      where: { id: row.id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: actorId,
        deleteReason: reason,
        status: "CANCELLED",
      },
    });
    // The entry the row posted leaves with it. It is keyed to this row, and
    // leaving it behind is what kept the books below the treasury after a
    // voucher and its reversal were deleted together: both rows went, the
    // original's debit stayed.
    await closeOutJournalEntries(tx as never, {
      referenceTypes: ["TREASURY_TX"],
      referenceId: row.id,
      companyId: voucherEffectCompanyId(row),
      reason: reason?.trim() || `إلغاء سند ${row.voucherNumber ?? ""}`.trim(),
      reversalReferenceType: "TREASURY_TX_REVERSAL",
    });
    await writeTreasuryAudit(tx, {
      transactionId: row.id,
      companyId: voucherEffectCompanyId(row),
      action: "DELETE",
      actorId,
      reason,
      oldValues: {
        status: row.status,
        amount: row.amount,
        treasuryId: row.treasuryId,
        direction: row.direction,
        description: row.description,
        deletedAs: "REVERSAL_PAIR",
      },
      newValues: { status: "CANCELLED", isDeleted: true },
    });
  }
  // The two rows cancel out (+amount and -amount in the same treasury), so the
  // stored balance is already correct once both are gone; only the running
  // balanceAfter labels need recalculating.
  await recomputeTreasuryBalanceAfter(tx, first.treasuryId);
  return tx.treasuryTransaction.findUnique({ where: { id: first.id } });
}

export async function softDeleteTreasuryTransaction(
  tx: PrismaTx,
  transactionId: string,
  actorId: string,
  reason?: string,
) {
  if (!reason?.trim()) throw new TreasuryError("سبب الحذف مطلوب", "DELETE_REASON_REQUIRED", 400);
  const trimmedReason = reason.trim();
  const original = await tx.treasuryTransaction.findUnique({ where: { id: transactionId } });
  if (!original) throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
  if (original.isDeleted) throw new TreasuryError("السند ده معكوس أو محذوف بالفعل ومحفوظ في سجل الخزينة للمراجعة — مفيش حاجة محتاجة حذف. تقدر تشوف السند العكسي في سجل حركات الخزينة، ولو عايز تسجل حركة جديدة اعمل سند جديد.", "TX_DELETED", 409);
  // Nothing here deletes a journal entry: deleting or reversing a document
  // closes out what it posted with a reversal entry that carries the reason,
  // and the original stays in the ledger for whoever reads it next.
  let closedOut = false;
  if (
    (original as { expenseId?: string | null }).expenseId ||
    (original.voucherType === "PAYMENT" && (original as { partyType?: string | null }).partyType === "EXPENSE")
  ) {
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: [EXPENSE_JE_REF],
      referenceId: original.id,
      companyId: original.companyId ?? "",
      reason: trimmedReason,
      reversalReferenceType: "EXPENSE_VOUCHER_REVERSAL",
    })) || closedOut;
  }
  // Deleting a customer collection takes the collection's own entry out of the
  // net, the same way reversing it does: the cash is gone from the treasury, so
  // the debit to cash and the credit to the receivable go with it — as a
  // reversal entry, never as a deletion.
  const deletedCollectionId = (original as { customerPaymentId?: string | null }).customerPaymentId;
  if (deletedCollectionId) {
    await auditEntryDeletion(tx, { referenceType: "CUSTOMER_PAYMENT", referenceId: deletedCollectionId }, "عكس قيد تحصيل مع سند الخزينة");
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: ["CUSTOMER_PAYMENT"],
      referenceId: deletedCollectionId,
      companyId: original.companyId ?? "",
      reason: trimmedReason,
      reversalReferenceType: "CUSTOMER_PAYMENT_REVERSAL",
    })) || closedOut;
  }
  const deletedSupplierPaymentId = (original as { supplierPaymentId?: string | null }).supplierPaymentId;
  if (deletedSupplierPaymentId) {
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: ["SUPPLIER_PAYMENT"],
      referenceId: deletedSupplierPaymentId,
      companyId: original.companyId ?? "",
      reason: trimmedReason,
      reversalReferenceType: "SUPPLIER_PAYMENT_REVERSAL",
    })) || closedOut;
  }
  // A settlement's voucher and its entry are one fact. Unverifying a settlement
  // cancels the voucher and puts the cash back, so the entry comes out of the
  // net with it — as a reversal, not a deletion.
  const deletedSettlementId = (original as { settlementId?: string | null }).settlementId;
  if (deletedSettlementId) {
    await auditEntryDeletion(tx, { referenceType: "SETTLEMENT", referenceId: deletedSettlementId }, "عكس قيد تسوية مع سند الخزينة");
    closedOut = (await closeOutJournalEntries(tx as never, {
      referenceTypes: ["SETTLEMENT"],
      referenceId: deletedSettlementId,
      companyId: original.companyId ?? "",
      reason: trimmedReason,
      reversalReferenceType: "SETTLEMENT_REVERSAL",
    })) || closedOut;
  }

  // A transfer is two legs in two treasuries, and either leg may itself have
  // been reversed. Handle the whole group first, so deleting one leg can never
  // leave the other leg — or a reversal — behind as an orphan.
  if (original.transferGroupId && typeof tx.treasuryTransaction.findMany === "function") {
    const legs = await tx.treasuryTransaction.findMany({
      where: { transferGroupId: original.transferGroupId, isDeleted: false },
      orderBy: { createdAt: "asc" },
    });
    if (legs.length > 1) {
      let requestedDeleted: unknown = null;
      for (const leg of legs) {
        const reversal = leg.reversedTransactionId
          ? await tx.treasuryTransaction.findUnique({ where: { id: leg.reversedTransactionId } })
          : await tx.treasuryTransaction.findFirst({
              where: { reversedTransactionId: leg.id, isDeleted: false },
            });
        let deleted: unknown;
        if (reversal && !reversal.isDeleted) {
          const [first, second] = leg.reversedTransactionId ? [reversal, leg] : [leg, reversal];
          deleted = await softDeleteReversalPair(tx, first, second, actorId, trimmedReason);
        } else if (leg.reversedTransactionId) {
          deleted = await softDeleteOrphanReversal(tx, leg, actorId, trimmedReason);
        } else {
          deleted = await softDeleteSingleTreasuryTransaction(tx, leg.id, actorId, trimmedReason);
        }
        if (leg.id === transactionId) requestedDeleted = deleted;
      }
      return requestedDeleted;
    }
  }

  const counterpart = original.reversedTransactionId
    ? await tx.treasuryTransaction.findUnique({ where: { id: original.reversedTransactionId } })
    : await tx.treasuryTransaction.findFirst({
        where: { reversedTransactionId: transactionId, isDeleted: false },
      });
  if (counterpart && !counterpart.isDeleted) {
    const [first, second] = original.reversedTransactionId ? [counterpart, original] : [original, counterpart];
    return softDeleteReversalPair(tx, first, second, actorId, trimmedReason);
  }
  if (original.reversedTransactionId) {
    // Its original is already gone, so this reversal is the only half left.
    return softDeleteOrphanReversal(tx, original, actorId, trimmedReason);
  }

  assertTreasuryTxMutable(original, "حذف");
  return softDeleteSingleTreasuryTransaction(tx, transactionId, actorId, trimmedReason);
}

export async function editTreasuryTransaction(
  tx: PrismaTx,
  transactionId: string,
  actorId: string,
  input: Record<string, unknown>,
) {
  // Serialize concurrent edits/deletes of the same voucher.
  await lockTreasuryTransaction(tx, transactionId);

  // A retried edit sends the id it sent the first time. If that request already
  // wrote an audit row, it was applied: answer with the voucher as it stands
  // instead of applying it twice. This is what makes a slow request that times
  // out on the client but succeeds on the server safe to retry.
  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 120)
      : null;
  if (clientRequestId) {
    const applied = await (
      tx as unknown as {
        treasuryTransactionAudit: {
          findFirst: (args: unknown) => Promise<{ id: string } | null>;
        };
      }
    ).treasuryTransactionAudit.findFirst({
      where: { transactionId, clientRequestId },
      select: { id: true },
    });
    if (applied) {
      const current = await tx.treasuryTransaction.findUnique({ where: { id: transactionId } });
      if (current) return current;
    }
  }

  const original = await tx.treasuryTransaction.findUnique({ where: { id: transactionId } });
  assertTreasuryTxMutable(original, "تعديل");
  await assertNotReversed(tx, transactionId, "تعديل");
  if (original.transferGroupId || original.voucherType === "TRANSFER") {
    throw new TreasuryError(
      "لا يمكن تعديل سند تحويل خزينة. البديل الصحيح: عكس التحويل وإنشاء تحويل جديد.",
      "EDIT_TRANSFER_BLOCKED",
      409,
    );
  }
  await assertTreasuryTxNotProcessed(tx, original, "تعديل");

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) throw new TreasuryError("سبب التعديل مطلوب", "EDIT_REASON_REQUIRED", 400);

  const nextAmount = input.amount !== undefined ? Number(input.amount) : Number(original.amount);
  if (!Number.isFinite(nextAmount) || nextAmount <= 0) throw new TreasuryError("المبلغ يجب أن يكون رقماً أكبر من صفر", "AMOUNT_INVALID", 400);

  const nextDate = input.transactionDate
    ? new Date(input.transactionDate as string | number | Date)
    : new Date(original.transactionDate);
  if (Number.isNaN(nextDate.getTime())) throw new TreasuryError("تاريخ الحركة غير صالح", "INVALID_DATE", 400);

  const nextTreasuryId =
    typeof input.treasuryId === "string" && input.treasuryId ? input.treasuryId : original.treasuryId;
  const nextDescription = String(input.description ?? original.description ?? "").trim();
  if (!nextDescription) throw new TreasuryError("البيان / الوصف مطلوب", "DESCRIPTION_REQUIRED", 400);

  const nextExpenseCategoryId =
    input.expenseCategoryId !== undefined
      ? typeof input.expenseCategoryId === "string" && input.expenseCategoryId
        ? input.expenseCategoryId
        : null
      : original.expenseCategoryId;

  const nextDirection = input.direction ?? original.direction;
  const nextVoucherType = input.voucherType ?? original.voucherType;
  const nextPartyType = input.partyType ?? original.partyType;
  if (
    nextDirection !== original.direction ||
    nextVoucherType !== original.voucherType ||
    nextPartyType !== original.partyType
  ) {
    throw new TreasuryError(
      "لا يمكن تغيير اتجاه الإذن أو نوعه أو نوع الطرف. البديل الصحيح: عكس السند وإنشاء سند جديد.",
      "EDIT_CORE_TYPE_BLOCKED",
      409,
    );
  }

  const nextTreasury = await tx.treasury.findUnique({ where: { id: nextTreasuryId } });
  if (!nextTreasury) throw new TreasuryError("الخزينة غير موجودة", "TREASURY_NOT_FOUND", 404);
  if (nextTreasury.companyId && nextTreasury.companyId !== original.companyId) {
    throw new TreasuryError("الخزينة المختارة لا تتبع هذه الشركة", "TREASURY_COMPANY_MISMATCH", 400);
  }
  if (!nextTreasury.isActive && nextTreasuryId !== original.treasuryId) {
    throw new TreasuryError("هذه الخزينة غير نشطة", "TREASURY_INACTIVE", 400);
  }

  const originalSnapshot = {
    amount: original.amount,
    transactionDate: original.transactionDate,
    treasuryId: original.treasuryId,
    description: original.description,
    expenseCategoryId: original.expenseCategoryId,
    customerId: original.customerId,
    supplierId: original.supplierId,
    employeeId: original.employeeId,
    investorId: original.investorId,
    contractId: original.contractId,
  };

  const amountChanged = Math.abs(nextAmount - Number(original.amount)) > 0.005;
  const treasuryChanged = nextTreasuryId !== original.treasuryId;
  const dateChanged =
    new Date(nextDate).toISOString().slice(0, 10) !==
    new Date(original.transactionDate).toISOString().slice(0, 10);
  const financialChange = amountChanged || treasuryChanged || dateChanged;

  const hasEmployeeLinkedRecord = Boolean(original.advanceId || original.loanId);
  const hasComplexLink = Boolean(
    original.expenseId ||
      original.supplierPaymentId ||
      original.customerPaymentId ||
      original.advanceId ||
      original.loanId ||
      original.customerId ||
      original.supplierId ||
      original.employeeId ||
      original.investorId ||
      original.settlementId ||
      original.purchaseOrderId ||
      original.contractId,
  );

  if (hasEmployeeLinkedRecord && financialChange) {
    throw new TreasuryError(
      "لا يمكن تعديل مبلغ أو تاريخ أو خزينة سند مرتبط بسلفة أو قرض من شاشة الخزينة. البديل الصحيح: تعديل السلفة/القرض من شاشة الموظفين أو عكس السند وإنشاء سند جديد.",
      "EDIT_LINKED_EMPLOYEE_REPOST_REQUIRED",
      409,
    );
  }

  // A receipt that a customer payment posted is edited with the payment: the
  // customer screen changes the payment and the receipt together, which is the
  // only path that keeps the debt, the ledger, the order distribution and the
  // treasury in step. Reversing and reposting it from here deleted the payment
  // row and recreated it, and the chain threw, so the edit came back as a
  // generic failure. Refuse with the way through instead.
  if (original.customerPaymentId && financialChange) {
    // Name the customer and the payment: the accountant is standing on a voucher
    // number and needs to know which payment row to open.
    const [customer, payment] = await Promise.all([
      original.customerId
        ? tx.customer.findUnique({ where: { id: original.customerId }, select: { name: true } })
        : Promise.resolve(null),
      tx.customerPayment.findUnique({
        where: { id: original.customerPaymentId },
        select: { amount: true, paymentDate: true },
      }),
    ]);
    const paymentLabel = payment
      ? `${Number(payment.amount)} بتاريخ ${new Date(payment.paymentDate).toISOString().slice(0, 10)}`
      : "غير متاحة الآن";
    throw new TreasuryError(
      `سند التحصيل ده مرتبط بدفعة العميل «${customer?.name ?? original.customerId}» بمبلغ ${paymentLabel}. الدفعة والسند بيتعدلوا مع بعض من شاشة العميل: افتح العميل «${customer?.name ?? ""}»، ثم «سجل الدفعات»، ثم «تعديل الدفعة». ولو محتاج تعديل من الخزينة، اعكس السند وسجّل سنداً جديداً.`,
      "EDIT_PAYMENT_VOUCHER_FROM_CUSTOMER",
      409,
    );
  }

  // A financial edit of a linked voucher must reverse the old voucher and post
  // a new one inside the same transaction so every linked record is reposted.
  if (hasComplexLink && financialChange) {
    if (original.status !== "POSTED") {
      throw new TreasuryError("يمكن تعديل الحركات المرحّلة فقط", "TX_NOT_POSTED", 400);
    }
    await reverseTreasuryTransaction(tx, transactionId, actorId, reason);
    const replacement = await postTreasuryTransaction(tx, {
      companyId: voucherEffectCompanyId(original),
      treasuryId: nextTreasuryId,
      direction: original.direction,
      voucherType: original.voucherType,
      amount: nextAmount,
      transactionDate: nextDate,
      description: nextDescription,
      partyType: original.partyType,
      customerId: original.customerId,
      supplierId: original.supplierId,
      employeeId: original.employeeId,
      employeePaymentKind: original.employeePaymentKind,
      investorId: original.investorId,
      contractId: original.contractId,
      expenseCategoryId: nextExpenseCategoryId,
      purchaseOrderId: original.purchaseOrderId,
      settlementId: original.settlementId,
      workshopBookId: original.workshopBookId,
      createdBy: actorId,
      ...(clientRequestId ? { clientRequestId: `${clientRequestId}:repost` } : {}),
      ...readOverdraftConfirmation(input),
    });
    await writeTreasuryAudit(tx, {
      transactionId,
      companyId: voucherEffectCompanyId(original),
      action: "EDIT",
      clientRequestId,
      actorId,
      reason,
      oldValues: originalSnapshot,
      newValues: {
        ...originalSnapshot,
        amount: nextAmount,
        transactionDate: nextDate,
        treasuryId: nextTreasuryId,
        description: nextDescription,
        expenseCategoryId: nextExpenseCategoryId,
        editMode: "REVERSE_REPOST",
        replacementTransactionId: (replacement as { id?: string }).id,
        replacementVoucherNumber: (replacement as { voucherNumber?: string }).voucherNumber,
      },
    });
    return replacement;
  }

  // Non-financial edits are applied in place (including linked record notes).
  if (original.expenseId && (input.expenseCategoryId !== undefined || !financialChange)) {
    let categoryName = "مصروفات خزينة";
    if (nextExpenseCategoryId) {
      const category = await tx.expenseCategory.findUnique({ where: { id: nextExpenseCategoryId } });
      if (!category) throw new TreasuryError("فئة المصروف غير موجودة", "CATEGORY_NOT_FOUND", 404);
      if (category.companyId && category.companyId !== original.companyId) {
        throw new TreasuryError("فئة المصروف لا تخص الشركة المختارة", "CATEGORY_COMPANY_MISMATCH", 400);
      }
      categoryName = category.name;
    }
    await tx.expense.update({
      where: { id: original.expenseId },
      data: {
        description: `[${original.voucherNumber}] ${nextDescription}`,
        categoryId: nextExpenseCategoryId,
        category: categoryName,
      },
    });
  }
  if (original.supplierPaymentId && !financialChange) {
    await tx.supplierPayment.update({
      where: { id: original.supplierPaymentId },
      data: { notes: nextDescription, treasuryId: nextTreasuryId },
    });
  }
  if (original.customerPaymentId && !financialChange) {
    await tx.customerPayment.update({
      where: { id: original.customerPaymentId },
      data: { notes: `[${original.voucherNumber}] ${nextDescription}`, treasuryId: nextTreasuryId },
    });
  }

  // Recalculate the treasury balance from the old signed amount to the new one.
  let balanceAfter: number | null = null;
  if (original.status === "POSTED") {
    const oldTreasury = await tx.treasury.findUnique({ where: { id: original.treasuryId } });
    if (!oldTreasury) throw new TreasuryError("الخزينة غير موجودة", "TREASURY_NOT_FOUND", 404);
    const oldSigned = original.direction === "IN" ? Number(original.amount) : -Number(original.amount);
    const newSigned = original.direction === "IN" ? nextAmount : -nextAmount;

    if (nextTreasuryId === original.treasuryId) {
      balanceAfter = Math.round((Number(oldTreasury.currentBalance) - oldSigned + newSigned) * 100) / 100;
      if (!oldTreasury.allowNegative && balanceAfter < 0) {
        throw new TreasuryError("رصيد الخزينة لا يكفي لتعديل هذا السند", "INSUFFICIENT_BALANCE", 400);
      }
      await tx.treasury.update({ where: { id: oldTreasury.id }, data: { currentBalance: balanceAfter } });
    } else {
      const oldBalance = Math.round((Number(oldTreasury.currentBalance) - oldSigned) * 100) / 100;
      if (!oldTreasury.allowNegative && oldBalance < 0) {
        throw new TreasuryError("رصيد الخزينة لا يكفي لتعديل هذا السند", "INSUFFICIENT_BALANCE", 400);
      }
      balanceAfter = Math.round((Number(nextTreasury.currentBalance) + newSigned) * 100) / 100;
      if (!nextTreasury.allowNegative && balanceAfter < 0) {
        throw new TreasuryError("رصيد الخزينة لا يكفي لتعديل هذا السند", "INSUFFICIENT_BALANCE", 400);
      }
      await tx.treasury.update({ where: { id: oldTreasury.id }, data: { currentBalance: oldBalance } });
      await tx.treasury.update({ where: { id: nextTreasury.id }, data: { currentBalance: balanceAfter } });
    }
  }

  const updated = await tx.treasuryTransaction.update({
    where: { id: transactionId },
    data: {
      amount: nextAmount,
      transactionDate: nextDate,
      treasuryId: nextTreasuryId,
      description: nextDescription,
      expenseCategoryId: nextExpenseCategoryId,
      balanceAfter,
      editedAt: new Date(),
      editedBy: actorId,
    },
  });
  await recomputeTreasuryBalanceAfter(tx, original.treasuryId);
  if (nextTreasuryId !== original.treasuryId) {
    await recomputeTreasuryBalanceAfter(tx, nextTreasuryId);
  }

  // The books follow the voucher. Without this an edited amount moved the box
  // and left the ledger on the old figure, so cash in the books and cash in the
  // treasury disagreed with nothing to explain it. The old entry is reversed
  // with the reason on it, never deleted, then the corrected one is posted.
  if (financialChange) {
    await closeOutJournalEntries(tx as never, {
      referenceTypes: [TREASURY_JE_REF],
      referenceId: transactionId,
      companyId: voucherEffectCompanyId(original),
      reason: `عكس قيد تعديل السند ${original.voucherNumber} من ${Math.round((Number(original.amount) || 0) * 100) / 100} إلى ${nextAmount}`,
      reversalReferenceType: "TREASURY_TX_REVERSAL",
    });
    await postTreasuryVoucherJournal(tx, updated as never, { keepExistingEntries: true });
  }

  await writeTreasuryAudit(tx, {
    transactionId,
    companyId: voucherEffectCompanyId(original),
    action: "EDIT",
    actorId,
    reason,
    clientRequestId,
    oldValues: originalSnapshot,
    newValues: {
      ...originalSnapshot,
      amount: nextAmount,
      transactionDate: nextDate,
      treasuryId: nextTreasuryId,
      description: nextDescription,
      expenseCategoryId: nextExpenseCategoryId,
    },
  });
  return updated;
}
