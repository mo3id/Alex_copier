import { prisma } from "@/lib/prisma";
import { formatNumberAr } from "@/lib/format-number";
import { buildSupplierStatement } from "@/lib/supplier-statement";
import { buildInvestorStatement } from "@/lib/investor-statement";
import type { TreasuryPartyType, TreasuryVoucherType } from "@/generated/prisma/client";

export interface PartyBalanceMetric {
  label: string;
  value: string;
  tone?: "default" | "positive" | "negative" | "warning" | "info";
}

/**
 * The investor's position inside the current month: the agreed monthly profit is
 * what the month owes him, the payments inside the month are what he already
 * took, and the difference is what is still his for this month.
 */
export interface PartyBalanceMonth {
  label: string;
  /** The fixed monthly amount agreed for this month. */
  entitlement: number;
  /** What is still owed from the months before this one. */
  carriedOver: number;
  /** carriedOver + entitlement: what the investor is owed right now. */
  totalDue: number;
  /** Payments made inside this month. */
  paid: number;
  /** totalDue - paid: what is still his for this month. */
  remaining: number;
}

export interface PartyBalanceSummary {
  partyType: TreasuryPartyType;
  partyId: string;
  partyName: string;
  /**
   * RECEIVABLE -> عليه للشركة (الشركة تطالب الطرف بمبلغ)
   * PAYABLE    -> له عند الشركة (الطرف يطلب من الشركة مبلغ)
   * SETTLED    -> متزن (0)
   * INFO       -> ملخص معلوماتي
   */
  standing: "RECEIVABLE" | "PAYABLE" | "SETTLED" | "INFO";
  headline: string;
  subheadline?: string;
  primaryAmount: number;
  suggestedAmount: number | null;
  suggestedLabel?: string;
  metrics: PartyBalanceMetric[];
  monthly?: PartyBalanceMonth;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmtMoney(n: number): string {
  return `${formatNumberAr(round2(n), { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;
}

function activeNonReversedIds<T extends { id: string; reversedTransactionId: string | null }>(rows: T[]): T[] {
  const reversedTargets = new Set(
    rows.map((r) => r.reversedTransactionId).filter((id): id is string => Boolean(id)),
  );
  return rows.filter((r) => !r.reversedTransactionId && !reversedTargets.has(r.id));
}

export async function getTreasuryPartyBalance(params: {
  companyId: string;
  partyType: TreasuryPartyType;
  partyId: string;
  voucherType?: TreasuryVoucherType;
}): Promise<PartyBalanceSummary | null> {
  const { companyId, partyType, partyId, voucherType } = params;

  if (partyType === "CUSTOMER") {
    const [customer, ledger, unpaidOrders] = await Promise.all([
      prisma.customer.findUnique({
        where: { id: partyId },
        select: { id: true, name: true, totalDebt: true, remainingDebt: true },
      }),
      prisma.customerLedger.findUnique({
        where: { customerId_companyId: { customerId: partyId, companyId } },
        select: { balance: true },
      }),
      prisma.salesOrder.findMany({
        where: {
          customerId: partyId,
          companyId,
          paymentMethod: { not: "CASH" },
          paymentStatus: { notIn: ["PAID"] },
        },
        select: { id: true, total: true, paidAmount: true },
      }),
    ]);

    if (!customer) return null;

    const unpaidOrdersTotal = round2(
      unpaidOrders.reduce((sum, o) => sum + Math.max(0, (o.total || 0) - (o.paidAmount || 0)), 0),
    );
    const companyBalance = round2(ledger ? ledger.balance : unpaidOrdersTotal);
    const groupBalance = round2(customer.remainingDebt || 0);
    const effectiveBalance = companyBalance !== 0 ? companyBalance : groupBalance;

    let standing: PartyBalanceSummary["standing"] = "SETTLED";
    let headline = "حساب العميل متزن (0 ج.م)";
    let suggestedAmount: number | null = null;
    let suggestedLabel: string | undefined;

    if (companyBalance > 0.005) {
      standing = "RECEIVABLE";
      headline = `عليه لهذه الشركة: ${fmtMoney(companyBalance)}`;
      if (voucherType === "RECEIPT") {
        suggestedAmount = companyBalance;
        suggestedLabel = "تعبئة المتبقي";
      }
    } else if (companyBalance < -0.005) {
      const credit = Math.abs(companyBalance);
      standing = "PAYABLE";
      headline = `له عند هذه الشركة (تحت الحساب): ${fmtMoney(credit)}`;
      if (voucherType === "PAYMENT") {
        suggestedAmount = credit;
        suggestedLabel = "تعبئة الرصيد المتاح";
      }
    } else if (groupBalance > 0.005) {
      standing = "RECEIVABLE";
      headline = `عليه للشركة / المجموعة: ${fmtMoney(groupBalance)}`;
      if (voucherType === "RECEIPT") {
        suggestedAmount = groupBalance;
        suggestedLabel = "تعبئة المديونية";
      }
    } else if (groupBalance < -0.005) {
      const credit = Math.abs(groupBalance);
      standing = "PAYABLE";
      headline = `له عند المجموعة (تحت الحساب): ${fmtMoney(credit)}`;
      if (voucherType === "PAYMENT") {
        suggestedAmount = credit;
        suggestedLabel = "تعبئة الرصيد المتاح";
      }
    }

    const subheadline =
      companyBalance === 0 && groupBalance !== 0
        ? `لا يوجد رصيد مسجل على هذه الشركة تحديداً، بينما إجمالي رصيده في المجموعة ${fmtMoney(Math.abs(groupBalance))}.`
        : unpaidOrders.length > 0
          ? `يوجد ${unpaidOrders.length} فاتورة آجلة غير مسددة في هذه الشركة بإجمالي ${fmtMoney(unpaidOrdersTotal)}.`
          : undefined;

    return {
      partyType,
      partyId: customer.id,
      partyName: customer.name,
      standing,
      headline,
      subheadline,
      primaryAmount: Math.abs(effectiveBalance),
      suggestedAmount,
      suggestedLabel,
      metrics: [
        {
          label: "رصيد هذه الشركة",
          value: fmtMoney(Math.abs(companyBalance)),
          tone: companyBalance > 0 ? "warning" : companyBalance < 0 ? "info" : "positive",
        },
        {
          label: "إجمالي كل الشركات",
          value: fmtMoney(Math.abs(groupBalance)),
          tone: groupBalance > 0 ? "warning" : groupBalance < 0 ? "info" : "default",
        },
        {
          label: "فواتير آجلة مفتوحة",
          value: `${unpaidOrders.length} (${fmtMoney(unpaidOrdersTotal)})`,
          tone: unpaidOrders.length > 0 ? "warning" : "default",
        },
      ],
    };
  }

  if (partyType === "SUPPLIER") {
    const supplier = await prisma.supplier.findUnique({
      where: { id: partyId },
      select: { id: true, name: true, companyId: true },
    });
    if (!supplier || supplier.companyId !== companyId) return null;

    const [orders, returns, supplierLedgers, payments, treasuryTxs] = await Promise.all([
      prisma.purchaseOrder.findMany({
        where: { supplierId: partyId },
        select: {
          id: true,
          supplierId: true,
          companyId: true,
          status: true,
          total: true,
          orderDate: true,
          createdAt: true,
          notes: true,
          paymentMethod: true,
          paidAmount: true,
        },
      }),
      prisma.returnTransaction.findMany({
        where: { supplierId: partyId, status: { in: ["APPROVED", "COMPLETED"] } },
        select: {
          id: true,
          supplierId: true,
          purchaseOrderId: true,
          total: true,
          status: true,
          createdAt: true,
        },
      }),
      // What the books carry for him before his first invoice: the voucher
      // screen must suggest the same balance the statement shows.
      prisma.supplierLedger.findMany({
        where: { supplierId: partyId },
        select: { balance: true },
      }),
      prisma.supplierPayment.findMany({
        where: { supplierId: partyId },
        select: {
          id: true,
          supplierId: true,
          companyId: true,
          purchaseOrderId: true,
          amount: true,
          paymentDate: true,
          paymentMethod: true,
          docNumber: true,
          notes: true,
          createdAt: true,
        },
      }),
      prisma.treasuryTransaction.findMany({
        where: { supplierId: partyId, partyType: "SUPPLIER", status: "POSTED" },
        select: {
          id: true,
          companyId: true,
          voucherType: true,
          voucherNumber: true,
          amount: true,
          transactionDate: true,
          description: true,
          reversedTransactionId: true,
          createdAt: true,
        },
      }),
    ]);

    const treasuryReceipts = activeNonReversedIds(treasuryTxs)
      .filter((t) => t.voucherType === "RECEIPT")
      .map((t) => ({
        id: `treasury-${t.id}`,
        supplierId: supplier.id,
        companyId: t.companyId,
        purchaseOrderId: null,
        amount: -t.amount,
        paymentDate: t.transactionDate,
        paymentMethod: "RECEIPT",
        docNumber: t.voucherNumber,
        notes: `استلام نقدية من المورد: ${t.description}`,
        createdAt: t.createdAt,
      }));

    const statement = buildSupplierStatement(
      supplier.id,
      orders.map((o) => ({
        ...o,
        orderDate: o.orderDate?.toISOString() ?? null,
        createdAt: o.createdAt.toISOString(),
      })),
      returns.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
      supplier.name,
      [...payments, ...treasuryReceipts],
      "ar",
      -supplierLedgers.reduce((sum, row) => sum + Number(row.balance || 0), 0),
    );

    const balance = round2(statement.balance);
    let standing: PartyBalanceSummary["standing"] = "SETTLED";
    let headline = "حساب المورد مسدّد بالكامل (0 ج.م)";
    let suggestedAmount: number | null = null;
    let suggestedLabel: string | undefined;

    if (balance > 0.005) {
      standing = "PAYABLE";
      headline = `المورد له عند الشركة: ${fmtMoney(balance)}`;
      if (voucherType === "PAYMENT") {
        suggestedAmount = balance;
        suggestedLabel = "تعبئة المستحق للمورد";
      }
    } else if (balance < -0.005) {
      const overpaid = Math.abs(balance);
      standing = "RECEIVABLE";
      headline = `على المورد للشركة (فائض سداد): ${fmtMoney(overpaid)}`;
      if (voucherType === "RECEIPT") {
        suggestedAmount = overpaid;
        suggestedLabel = "تعبئة المبلغ المسترد";
      }
    }

    return {
      partyType,
      partyId: supplier.id,
      partyName: supplier.name,
      standing,
      headline,
      primaryAmount: Math.abs(balance),
      suggestedAmount,
      suggestedLabel,
      metrics: [
        { label: "إجمالي المشتريات", value: fmtMoney(statement.totalPurchases), tone: "default" },
        { label: "إجمالي المدفوعات", value: fmtMoney(statement.totalPaid), tone: "info" },
        {
          label: balance >= 0 ? "الرصيد المستحق له" : "فائض لدى المورد",
          value: fmtMoney(Math.abs(balance)),
          tone: balance > 0 ? "warning" : balance < 0 ? "positive" : "positive",
        },
      ],
    };
  }

  if (partyType === "EMPLOYEE") {
    const employee = await prisma.employee.findUnique({
      where: { id: partyId },
      select: { id: true, companyId: true, fullName: true, fullNameAr: true, baseSalary: true },
    });
    if (!employee || employee.companyId !== companyId) return null;

    const [advances, loans, unpaidPayrollItems] = await Promise.all([
      prisma.employeeAdvance.findMany({
        where: { employeeId: partyId, companyId, status: { in: ["APPROVED", "DEDUCTING"] } },
        select: { id: true, amount: true, status: true, disbursedAt: true, payrollItemId: true },
      }),
      prisma.employeeLoan.findMany({
        where: { employeeId: partyId, companyId, status: { in: ["APPROVED", "DEDUCTING"] } },
        select: {
          id: true,
          totalAmount: true,
          status: true,
          disbursedAt: true,
          Installments: {
            where: { status: "PENDING_PAY" },
            select: { amount: true },
          },
        },
      }),
      prisma.payrollItem.findMany({
        where: {
          employeeId: partyId,
          PayrollRun: { companyId, status: { in: ["APPROVED", "LOCKED"] }, disbursedAt: null },
        },
        select: { netSalary: true },
      }),
    ]);

    const unpaidPayroll = round2(unpaidPayrollItems.reduce((s, item) => s + (item.netSalary || 0), 0));
    const approvedUndisbursedAdvances = round2(
      advances.filter((a) => a.status === "APPROVED" && !a.disbursedAt).reduce((s, a) => s + a.amount, 0),
    );
    const activeDisbursedAdvances = round2(
      advances.filter((a) => a.disbursedAt !== null && !a.payrollItemId).reduce((s, a) => s + a.amount, 0),
    );
    const approvedUndisbursedLoans = round2(
      loans.filter((l) => l.status === "APPROVED" && !l.disbursedAt).reduce((s, l) => s + l.totalAmount, 0),
    );
    const activeLoanRemaining = round2(
      loans
        .filter((l) => l.disbursedAt !== null)
        .reduce((s, l) => s + l.Installments.reduce((acc, inst) => acc + inst.amount, 0), 0),
    );

    const owedByEmployee = round2(activeDisbursedAdvances + activeLoanRemaining);
    const waitingToDisburse = round2(
      unpaidPayroll + approvedUndisbursedAdvances + approvedUndisbursedLoans,
    );

    let standing: PartyBalanceSummary["standing"] = "INFO";
    let headline = `الراتب الأساسي: ${fmtMoney(employee.baseSalary || 0)} — لا توجد سلف أو قروض قائمة`;
    let subheadline: string | undefined;

    if (unpaidPayroll > 0 && owedByEmployee > 0) {
      standing = "PAYABLE";
      headline = `له رواتب مستحقة ${fmtMoney(unpaidPayroll)} — وعليه سلف/قروض ${fmtMoney(owedByEmployee)}`;
    } else if (unpaidPayroll > 0) {
      standing = "PAYABLE";
      headline = `له رواتب مستحقة غير مصروفة: ${fmtMoney(unpaidPayroll)}`;
    } else if (approvedUndisbursedAdvances + approvedUndisbursedLoans > 0) {
      standing = "PAYABLE";
      headline = `له سلفة/قرض معتمد ينتظر الصرف: ${fmtMoney(approvedUndisbursedAdvances + approvedUndisbursedLoans)}`;
      if (owedByEmployee > 0) {
        subheadline = `كما يوجد على الموظف سلف/أقساط قروض قائمة بقيمة ${fmtMoney(owedByEmployee)}.`;
      }
    } else if (owedByEmployee > 0) {
      standing = "RECEIVABLE";
      headline = `على الموظف سلف/قروض قائمة: ${fmtMoney(owedByEmployee)}`;
    }

    return {
      partyType,
      partyId: employee.id,
      partyName: employee.fullNameAr || employee.fullName,
      standing,
      headline,
      subheadline,
      primaryAmount: unpaidPayroll > 0 ? unpaidPayroll : owedByEmployee || waitingToDisburse,
      suggestedAmount: unpaidPayroll > 0 && voucherType === "PAYMENT" ? unpaidPayroll : null,
      suggestedLabel: unpaidPayroll > 0 ? "تعبئة صافي الراتب المستحق" : undefined,
      metrics: [
        { label: "الراتب الأساسي", value: fmtMoney(employee.baseSalary || 0), tone: "default" },
        {
          label: "رواتب مستحقة",
          value: fmtMoney(unpaidPayroll),
          tone: unpaidPayroll > 0 ? "info" : "default",
        },
        {
          label: "سلف قائمة عليه",
          value: fmtMoney(activeDisbursedAdvances),
          tone: activeDisbursedAdvances > 0 ? "warning" : "default",
        },
        {
          label: "متبقي قروض عليه",
          value: fmtMoney(activeLoanRemaining),
          tone: activeLoanRemaining > 0 ? "warning" : "default",
        },
      ],
    };
  }

  if (partyType === "INVESTOR") {
    const [investor, distributions, treasuryTxs] = await Promise.all([
      prisma.investor.findUnique({
        where: { id: partyId },
        select: {
          id: true,
          name: true,
          companyId: true,
          investedAmount: true,
          monthlyProfit: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.investorDistribution.findMany({
        where: { investorId: partyId },
        select: {
          id: true,
          amount: true,
          paidAt: true,
          createdAt: true,
          cycle: { select: { id: true, cycleDate: true, notes: true } },
        },
      }),
      prisma.treasuryTransaction.findMany({
        where: { investorId: partyId, partyType: "INVESTOR", status: "POSTED" },
        select: {
          id: true,
          voucherNumber: true,
          voucherType: true,
          direction: true,
          amount: true,
          transactionDate: true,
          description: true,
          status: true,
          reversedTransactionId: true,
          treasuryId: true,
          treasury: { select: { id: true, name: true } },
        },
      }),
    ]);

    if (!investor || investor.companyId !== companyId) return null;

    const statement = buildInvestorStatement(investor, distributions, treasuryTxs);
    const unpaidProfits = statement.balance;
    const totalPaidOut = statement.totalPaid;
    const totalPaidIn = statement.totalCapitalDeposited;

    const standing: PartyBalanceSummary["standing"] =
      unpaidProfits > 0.005 ? "PAYABLE" : unpaidProfits < -0.005 ? "RECEIVABLE" : "INFO";
    const headline =
      unpaidProfits > 0.005
        ? `له أرباح مستحقة: ${fmtMoney(unpaidProfits)}`
        : unpaidProfits < -0.005
          ? `مصروف زيادة / تحت الحساب: ${fmtMoney(Math.abs(unpaidProfits))}`
          : `رأس المال المستثمر: ${fmtMoney(investor.investedAmount || 0)}`;

    return {
      partyType,
      partyId: investor.id,
      partyName: investor.name,
      standing,
      headline,
      subheadline:
        statement.totalProfits > 0 || totalPaidOut > 0 || totalPaidIn > 0
          ? `إجمالي الأرباح: ${fmtMoney(statement.totalProfits)} • المصروف: ${fmtMoney(totalPaidOut)}`
          : undefined,
      primaryAmount: unpaidProfits > 0 ? unpaidProfits : investor.investedAmount || 0,
      suggestedAmount: unpaidProfits > 0 && voucherType === "PAYMENT" ? unpaidProfits : null,
      suggestedLabel: unpaidProfits > 0 ? "تعبئة الأرباح المستحقة" : undefined,
      monthly: {
        label: `${statement.month.month}/${statement.month.year}`,
        entitlement: statement.month.entitlement,
        carriedOver: statement.month.carriedOver,
        totalDue: statement.month.totalDue,
        paid: statement.month.paid,
        remaining: statement.month.remaining,
      },
      metrics: [
        { label: "رأس المال", value: fmtMoney(investor.investedAmount || 0), tone: "default" },
        {
          label: "إجمالي الأرباح",
          value: fmtMoney(statement.totalProfits),
          tone: statement.totalProfits > 0 ? "info" : "default",
        },
        { label: "المصروف من الخزينة", value: fmtMoney(totalPaidOut), tone: "warning" },
        {
          label: `مستحق الشهر ${statement.month.month}/${statement.month.year}`,
          value: fmtMoney(statement.month.entitlement),
          tone: "info",
        },
        {
          label: "المتبقي من شهور سابقة",
          value: fmtMoney(statement.month.carriedOver),
          tone: statement.month.carriedOver > 0 ? "warning" : "default",
        },
        {
          label: "إجمالي المستحق",
          value: fmtMoney(statement.month.totalDue),
          tone: "info",
        },
        {
          label: "المصروف له هذا الشهر",
          value: fmtMoney(statement.month.paid),
          tone: statement.month.paid > 0 ? "warning" : "default",
        },
        {
          label: "الباقي بعد صرف الشهر",
          value: fmtMoney(Math.abs(statement.month.remaining)),
          tone: statement.month.remaining >= 0 ? "positive" : "negative",
        },
        {
          label: unpaidProfits >= 0 ? "المتبقي المستحق" : "فائض منصرف",
          value: fmtMoney(Math.abs(unpaidProfits)),
          tone: unpaidProfits > 0 ? "positive" : "default",
        },
      ],
    };
  }

  if (partyType === "MAINTENANCE_CONTRACT" || partyType === "RENTAL") {
    const contract = await prisma.contract.findUnique({
      where: { id: partyId },
      select: {
        id: true,
        contractNumber: true,
        value: true,
        amountPaid: true,
        customer: { select: { id: true, name: true, remainingDebt: true } },
      },
    });
    if (!contract) return null;

    const remaining = round2(Math.max(0, Number(contract.value) - Number(contract.amountPaid)));
    return {
      partyType,
      partyId: contract.id,
      partyName: contract.customer?.name
        ? `${contract.contractNumber} — ${contract.customer.name}`
        : contract.contractNumber,
      standing: remaining > 0 ? "RECEIVABLE" : "SETTLED",
      headline:
        remaining > 0
          ? `متبقي على العقد للتحصيل: ${fmtMoney(remaining)}`
          : "العقد محصّل بالكامل (0 ج.م)",
      primaryAmount: remaining,
      suggestedAmount: remaining > 0 && voucherType === "RECEIPT" ? remaining : null,
      suggestedLabel: remaining > 0 ? "تعبئة المتبقي على العقد" : undefined,
      metrics: [
        { label: "قيمة العقد", value: fmtMoney(Number(contract.value)), tone: "default" },
        { label: "المحصّل", value: fmtMoney(Number(contract.amountPaid)), tone: "positive" },
        {
          label: "المتبقي",
          value: fmtMoney(remaining),
          tone: remaining > 0 ? "warning" : "positive",
        },
      ],
    };
  }

  return null;
}
