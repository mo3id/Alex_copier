import { createHash, randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { getEffectiveTotal, recalculatePaymentStatus } from "@/lib/payment-status";
import { calculateInstallments } from "@/lib/hr/installments";
import type {
  TreasuryEmployeePaymentKind,
  TreasuryPartyType,
  TreasuryTxDirection,
  TreasuryTxStatus,
  TreasuryVoucherType,
} from "@/generated/prisma/client";

const MAINTENANCE_CONTRACT_TYPES = new Set([
  "MAINTENANCE",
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

  const sharedActive = await tx.treasury.findFirst({
    where: { companyId: null, isActive: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });
  if (sharedActive) return sharedActive;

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
    select: { id: true },
  });
  if (!treasury) {
    throw new TreasuryError("الخزينة المختارة غير صالحة لهذه الشركة", "TREASURY_INVALID", 400);
  }
  return treasury.id;
}

/**
 * Generates a sequential voucher number per company, voucher type, and year.
 * Example: RCV-2026-0001, PAY-2026-0001, TRF-2026-0001.
 */
export async function nextVoucherNumber(
  tx: PrismaTx,
  companyId: string,
  voucherType: TreasuryVoucherType,
  date: Date = new Date(),
): Promise<string> {
  const prefix =
    voucherType === "RECEIPT" ? "RCV" : voucherType === "PAYMENT" ? "PAY" : "TRF";
  const year = date.getFullYear();
  const base = `${prefix}-${year}-`;
  const lockKey = `treasury-voucher:${companyId}:${voucherType}:${year}`;

  if (typeof tx.$executeRaw === "function") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;
  } else if (typeof tx.$queryRaw === "function") {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)::text`;
  }

  const latest = await tx.treasuryTransaction.findFirst({
    where: {
      companyId,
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

export interface PostTreasuryTxInput {
  companyId: string;
  treasuryId?: string | null;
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
  workshopBookId?: string | null;
  transferGroupId?: string | null;
  reversedTransactionId?: string | null;
  clientRequestId?: string | null;
  status?: TreasuryTxStatus;
  createdBy: string;
  skipSideEffects?: boolean;
  allowNegativeOverride?: boolean;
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
  if (treasury.companyId !== null && treasury.companyId !== input.companyId) {
    throw new TreasuryError("الخزينة المختارة لا تتبع هذه الشركة", "TREASURY_COMPANY_MISMATCH", 400);
  }
  if (!treasury.isActive) {
    throw new TreasuryError("هذه الخزينة غير نشطة", "TREASURY_INACTIVE", 400);
  }

  const status: TreasuryTxStatus = input.status ?? "POSTED";
  const txDate = input.transactionDate ?? new Date();
  const voucherNumber = await nextVoucherNumber(tx, input.companyId, input.voucherType, txDate);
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

  if (status === "POSTED") {
    const delta = input.direction === "IN" ? amount : -amount;
    const allowNegativeForTx =
      treasury.allowNegative ||
      Boolean(input.allowNegativeOverride) ||
      partyType === "EMPLOYEE";
    if (
      input.direction === "OUT" &&
      !allowNegativeForTx &&
      treasury.currentBalance < amount
    ) {
      throw new TreasuryError(
        `رصيد الخزينة (${treasury.currentBalance.toFixed(2)}) لا يكفي لصرف هذا المبلغ`,
        "INSUFFICIENT_TREASURY_BALANCE",
        400,
      );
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
          select: { id: true, companyId: true },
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

  return tx.treasuryTransaction.create({
    data: {
      ...(txId ? { id: txId } : {}),
      voucherNumber,
      companyId: input.companyId,
      treasuryId: treasury.id,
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
      workshopBookId: input.workshopBookId ?? null,
      transferGroupId: input.transferGroupId ?? null,
      reversedTransactionId: input.reversedTransactionId ?? null,
      createdBy: input.createdBy,
      postedBy: status === "POSTED" ? input.createdBy : null,
      postedAt: status === "POSTED" ? new Date() : null,
    },
    include: TREASURY_TX_INCLUDE,
  });
}

/**
 * Transfers cash between two treasuries belonging to the SAME company.
 */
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

  return { outTx, inTx };
}

/**
 * Reverses a POSTED treasury transaction by creating a counter-entry and
 * reverting any linked operational record (Expense, SupplierPayment, Customer,
 * employee advance/loan disbursement, or contract collection).
 */
export async function reverseTreasuryTransaction(
  tx: PrismaTx,
  transactionId: string,
  actorId: string,
  reason?: string,
) {
  const original = await tx.treasuryTransaction.findUnique({
    where: { id: transactionId },
  });
  if (!original) {
    throw new TreasuryError("الحركة غير موجودة", "TREASURY_TX_NOT_FOUND", 404);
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
    await tx.supplierPayment.deleteMany({ where: { id: original.supplierPaymentId } });
  }
  if (original.customerPaymentId && original.customerId) {
    await tx.customerPayment.deleteMany({ where: { id: original.customerPaymentId } });
    await tx.customer.update({
      where: { id: original.customerId },
      data: { remainingDebt: { increment: original.amount } },
    });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: original.customerId, companyId: original.companyId } },
      update: { balance: { increment: original.amount } },
      create: { customerId: original.customerId, companyId: original.companyId, balance: original.amount },
    });
  } else if (original.voucherType === "PAYMENT" && original.partyType === "CUSTOMER" && original.customerId) {
    await tx.customer.update({
      where: { id: original.customerId },
      data: { remainingDebt: { decrement: original.amount } },
    });
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: original.customerId, companyId: original.companyId } },
      update: { balance: { decrement: original.amount } },
      create: { customerId: original.customerId, companyId: original.companyId, balance: -original.amount },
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
          "لا يمكن عكس صرف سلفة تم سدادها أو خصمها في مسير الرواتب",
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
    } else if (original.voucherType === "RECEIPT") {
      if (advance?.payrollItemId) {
        throw new TreasuryError(
          "لا يمكن عكس سداد سلفة مخصومة ضمن مسير رواتب مقفل",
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

  return postTreasuryTransaction(tx, {
    companyId: original.companyId,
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
  });
}

