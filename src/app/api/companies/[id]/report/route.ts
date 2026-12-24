import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAnyPage } from "@/lib/auth-helpers";
import { canViewCompanyReport } from "@/lib/company-scope";
import { purchaseCostOfGoodsSold } from "@/lib/purchase-pricing";
import { computeGrossProfit } from "@/lib/report-profit";

interface MonthlyData {
  month: string;
  sales: number;
  purchases: number;
  expenses: number;
  settlements: number;
}

type DateFilter = {
  createdAt?: { gte?: Date; lte?: Date };
};

/**
 * Per-company financial report.
 *
 * All figures are grouped strictly by `companyId` so that every transaction
 * (sales, purchases, expenses, settlements, returns) rolls up to exactly one
 * company. Financial statements (income statement + cash position) are derived
 * live from these operational modules — not from a separate accounting table —
 * so a newly created sales/purchase invoice appears here automatically.
 */
async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAnyPage("reports", "companies");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const company = await prisma.company.findUnique({
      where: { id },
      select: { id: true, name: true, nameAr: true },
    });
    if (!company) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // The report exposes salaries, so reading another company's numbers is not
    // a harmless mistake. Access is the per-user grant edited on the roles
    // screen: explicit grants when present, otherwise the user's home company;
    // the general manager may read any of them — see `@/lib/company-scope`.
    if (!canViewCompanyReport(user, id)) {
      return NextResponse.json(
        { error: "هذا التقرير يخص شركة أخرى", code: "CROSS_COMPANY" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");
    // A date the report cannot read is the reader's mistake, not a broken
    // server: it used to reach Prisma as an Invalid Date and come back as a 500
    // «تعذر تحميل البيانات», which says nothing about the field to fix.
    for (const [name, value] of [["من تاريخ", fromParam], ["إلى تاريخ", toParam]] as const) {
      if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return NextResponse.json(
          { error: `${name}: اكتب التاريخ بصيغة سنة-شهر-يوم، مثال 2026-12-01`, code: "INVALID_DATE" },
          { status: 400 },
        );
      }
      if (value && Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime())) {
        return NextResponse.json(
          { error: `${name}: التاريخ غير موجود في التقويم. راجع اليوم والشهر.`, code: "INVALID_DATE" },
          { status: 400 },
        );
      }
    }
    // «من» after «إلى» used to come back as a page of zeros with no explanation.
    if (fromParam && toParam && fromParam > toParam) {
      return NextResponse.json(
        { error: "تاريخ البداية بعد تاريخ النهاية — اعكس التاريخين أو صحّحهما.", code: "INVALID_RANGE" },
        { status: 400 },
      );
    }
    // Period boundaries are read as UTC on purpose, and the same on every host.
    // Parsing them as the server's local time made the report shift by the
    // host's offset: on a UTC+2 machine the payroll section of a December report
    // vanished, because a period ending 2026-12-31T23:59:59.999Z fell outside a
    // window that stopped two hours earlier. Order and invoice dates are stored
    // at UTC midnight, so UTC is the one timezone they all agree on.
    const from = fromParam ? new Date(`${fromParam}T00:00:00.000Z`) : null;
    // The end date is inclusive of the whole UTC day.
    const to = toParam ? new Date(`${toParam}T23:59:59.999Z`) : null;

    const dateFilter: DateFilter = from || to
      ? {
          createdAt: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {};

    const orderDateFilter = from || to
      ? {
          orderDate: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {};

    const txDateFilter = from || to
      ? {
          transactionDate: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {};

    const treasuryFinder = prisma.treasury?.findMany;
    const treasuryTxFinder = prisma.treasuryTransaction?.findMany;

    const [salesOrders, purchaseOrders, expenses, settlements, returnTransactions, treasuries, treasuryTxs] =
      await Promise.all([
        prisma.salesOrder.findMany({
          where: { companyId: id, ...orderDateFilter },
          include: {
            items: { include: { product: true } },
            customer: true,
          },
          orderBy: { orderDate: "desc" },
        }),
        prisma.purchaseOrder.findMany({
          where: { companyId: id, ...orderDateFilter },
          include: {
            items: { include: { product: true } },
            supplier: true,
          },
          orderBy: { orderDate: "desc" },
        }),
        prisma.expense.findMany({
          where: { companyId: id, ...dateFilter },
          orderBy: { date: "desc" },
        }),
        prisma.settlement.findMany({
          where: { companyId: id, ...dateFilter },
          include: {
            collector: { select: { id: true, name: true } },
            verifier: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.returnTransaction.findMany({
          where: { companyId: id, ...dateFilter },
          include: { product: true, customer: true, supplier: true },
          orderBy: { createdAt: "desc" },
        }),
        typeof treasuryFinder === "function"
          ? treasuryFinder({
              where: { companyId: id, isActive: true },
              select: {
                id: true,
                name: true,
                code: true,
                type: true,
                currency: true,
                currentBalance: true,
              },
              orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
            })
          : Promise.resolve([]),
        typeof treasuryTxFinder === "function"
          ? treasuryTxFinder({
              where: { companyId: id, status: "POSTED", ...txDateFilter },
              select: {
                id: true,
                voucherNumber: true,
                voucherType: true,
                direction: true,
                amount: true,
                transactionDate: true,
                description: true,
                partyType: true,
                employeePaymentKind: true,
                expenseId: true,
                customerPaymentId: true,
                supplierPaymentId: true,
                settlementId: true,
                advanceId: true,
                loanId: true,
                reversedTransactionId: true,
                customer: { select: { name: true } },
                supplier: { select: { name: true } },
                employee: { select: { fullName: true, fullNameAr: true } },
                investor: { select: { name: true } },
                contract: { select: { contractNumber: true } },
              },
              orderBy: { transactionDate: "desc" },
            })
          : Promise.resolve([]),
      ]);

    // ─────────────────────────────────────────────────────────
    // SALES
    // ─────────────────────────────────────────────────────────
    const totalSales = salesOrders.reduce((sum, o) => sum + (o.total || 0), 0);
    // Revenue net of the VAT, and everything else the income statement needs,
    // comes from `loadCompanyIncomeStatement` below: one definition of profit
    // for every screen.
    const totalSalesCount = salesOrders.length;
    const salesByPaymentMethod: Record<string, number> = {
      CASH: 0,
      CREDIT: 0,
    };
    for (const order of salesOrders) {
      salesByPaymentMethod[order.paymentMethod] =
        (salesByPaymentMethod[order.paymentMethod] || 0) + (order.total || 0);
    }

    // ─────────────────────────────────────────────────────────
    // LIVE PAID / DEBT
    // The authoritative source of "how much of company X's credit was paid" is
    // each SalesOrder.paidAmount, because orders are definitively company-linked
    // and every customer payment (from the customer page or per-invoice) updates
    // the matching order's paidAmount. Reading this live makes the report always
    // reflect the real money received as soon as a payment lands.
    // ─────────────────────────────────────────────────────────
    const creditOrders = salesOrders.filter((o) => o.paymentMethod !== "CASH");

    // Live-enrich each order's paid amount + payment status from paidAmount.
    const liveSalesOrders = salesOrders.map((o) =>
      o.paymentMethod === "CASH"
        ? { ...o, paidAmount: o.total, paymentStatus: "PAID" }
        : {
            ...o,
            paidAmount: o.paidAmount || 0,
            paymentStatus:
              (o.paidAmount || 0) >= (o.total || 0) && (o.total || 0) > 0
                ? "PAID"
                : (o.paidAmount || 0) > 0
                  ? "PARTIAL"
                  : "PENDING",
          },
    );

    // Cash actually received from sales (paid portion). For cash orders the
    // full total counts; for non-cash orders the live paidAmount.
    const cashFromSales =
      salesOrders.reduce(
        (sum, o) => sum + (o.paymentMethod === "CASH" ? o.total : o.paidAmount || 0),
        0,
      );

    // ─────────────────────────────────────────────────────────
    // CUSTOMER DEBT (المبالغ المستحقة من العملاء) — live
    // outstanding = credit sales − paidAmount, per customer, from orders
    // (which are the source of truth and always company-scoped).
    // ─────────────────────────────────────────────────────────
    const totalCustomerDebt = creditOrders.reduce(
      (sum, o) => sum + Math.max(0, (o.total || 0) - (o.paidAmount || 0)),
      0,
    );

    // Per-customer outstanding balance (sum of unpaid portions of credit orders)
    const creditByCustomer = new Map<string, { name: string; phone: string | null; balance: number }>();
    for (const order of creditOrders) {
      if (!order.customer) continue;
      const outstanding = Math.max(0, (order.total || 0) - (order.paidAmount || 0));
      if (outstanding <= 0) continue;
      const entry = creditByCustomer.get(order.customerId) ?? {
        name: order.customer.name || "—",
        phone: (order.customer as unknown as { phone?: string | null })?.phone ?? null,
        balance: 0,
      };
      entry.balance += outstanding;
      creditByCustomer.set(order.customerId, entry);
    }
    // Include customers who have an outstanding balance (> 0)
    const customerDebtDetails = [...creditByCustomer.entries()]
      .map(([customerId, info]) => ({
        customerId,
        customerName: info.name,
        phone: info.phone,
        balance: info.balance,
      }))
      .filter((d) => d.balance > 0)
      .sort((a, b) => b.balance - a.balance);

    // ─────────────────────────────────────────────────────────
    // PURCHASES
    // ─────────────────────────────────────────────────────────
    const payablePurchases = purchaseOrders.filter((o) => o.status !== "DRAFT" && o.status !== "CANCELLED");
    const totalPurchases = payablePurchases.reduce((sum, o) => sum + (o.total || 0), 0);
    const purchaseShippingCost = purchaseCostOfGoodsSold(payablePurchases) - totalPurchases;
    const totalPurchasesCount = payablePurchases.length;
    // Cash paid out for purchases: actual paid amount (cash purchases / partial upfront payments).
    const cashForPurchases = payablePurchases.reduce((sum, o) => {
      const paid = o.paidAmount;
      if (typeof paid === "number") return sum + Math.max(0, Math.min(paid, o.total || 0));
      return sum + (o.paymentMethod === "CASH" ? (o.total || 0) : 0);
    }, 0);

    // ─────────────────────────────────────────────────────────
    // EXPENSES
    // ─────────────────────────────────────────────────────────
    const totalExpenses = expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const expensesByCategory: Record<string, number> = {};
    for (const expense of expenses) {
      expensesByCategory[expense.category] =
        (expensesByCategory[expense.category] || 0) + (expense.amount || 0);
    }

    // ─────────────────────────────────────────────────────────
    // RETURNS (split sale vs purchase returns)
    // ─────────────────────────────────────────────────────────
    const salesReturns = returnTransactions
      .filter((r) => r.type === "SALE_RETURN")
      .reduce((sum, r) => sum + (r.total || 0), 0);
    const purchaseReturns = returnTransactions
      .filter((r) => r.type === "PURCHASE_RETURN")
      .reduce((sum, r) => sum + (r.total || 0), 0);
    const totalReturns = salesReturns + purchaseReturns;

    // ─────────────────────────────────────────────────────────
    // SETTLEMENTS
    // ADDITION = money coming in (positive), SUBTRACTION = money going out (negative)
    // ─────────────────────────────────────────────────────────
    const settlementSignedValue = (s: { amount: number; direction?: string }) =>
      s.direction === "SUBTRACTION" ? -(s.amount || 0) : (s.amount || 0);

    const totalSettlements = settlements
      .filter((s) => s.status === "VERIFIED")
      .reduce((sum, s) => sum + settlementSignedValue(s), 0);
    const totalSettlementsPending = settlements
      .filter((s) => s.status === "INITIAL")
      .reduce((sum, s) => sum + settlementSignedValue(s), 0);
    const settlementsCount = settlements.length;


    // ─────────────────────────────────────────────────────────
    // HR / PAYROLL
    // The payroll cost that hits the income statement is the employer's real
    // cost of the staff: gross pay + the employer's insurance share, minus the
    // money the company recovers from the employees (penalties, absences and
    // lateness are credited back against the payroll expense at lock time).
    // Only LOCKED runs are counted — a draft or an approved-but-unlocked run
    // has not been booked yet.
    // ─────────────────────────────────────────────────────────
    const periodDateFilter = from || to
      ? {
          endDate: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {};

    const employeeSelect = {
      id: true,
      code: true,
      fullName: true,
      fullNameAr: true,
      Department: { select: { name: true, nameAr: true } },
      JobTitle: { select: { title: true, titleAr: true } },
    } as const;

    const [
      payrollRuns,
      employeeAdvances,
      employeeLoans,
      employeeBonuses,
      employeePenalties,
      headcount,
    ] = await Promise.all([
      prisma.payrollRun.findMany({
        where: { companyId: id, Period: { companyId: id, ...periodDateFilter } },
        include: {
          Period: true,
          Items: { include: { Employee: { select: employeeSelect } } },
        },
        orderBy: [{ Period: { year: "asc" } }, { Period: { month: "asc" } }],
      }),
      prisma.employeeAdvance.findMany({
        where: { companyId: id, ...dateFilter },
        include: { Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.employeeLoan.findMany({
        where: { companyId: id, ...dateFilter },
        include: { Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.employeeBonus.findMany({
        where: { companyId: id, ...dateFilter },
        include: { Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.employeePenalty.findMany({
        where: { companyId: id, ...dateFilter },
        include: { Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.employee.count({ where: { companyId: id } }),
    ]);

    const round2 = (n: number) => Math.round(n * 100) / 100;

    const employerCostOfRun = (r: {
      totalGross: number;
      totalCompanyInsurance: number;
      totalPenalties: number;
      totalAbsenceDeductions: number;
      totalLateDeductions: number;
    }) =>
      // The employer's cost is the gross payroll plus its share of insurance.
      // Penalties, absence and lateness are money the employee loses, not money
      // the company stops owing: the accrual debits the full gross to salary
      // expense and credits the withheld part to its own account. Netting them
      // here made this line read the net (5200) beside a ledger expense of 5300.
      round2((r.totalGross || 0) + (r.totalCompanyInsurance || 0));

    // Payroll cost is counted on the same basis as revenue: everything the
    // period has been charged with, not only what has been paid. A run that is
    // CALCULATED, APPROVED or LOCKED is part of the period's cost; a DRAFT run
    // has not been computed yet and is not. Counting locked runs only made this
    // line disagree with the payroll screen for the same period.
    const payrollCostRuns = payrollRuns.filter((r) => r.status !== "DRAFT");
    const payrollCost = round2(payrollCostRuns.reduce((sum, r) => sum + employerCostOfRun(r), 0));

    // Per-employee payroll roll-up across the same runs the table and the
    // payroll screen count: a run that is CALCULATED or APPROVED is part of the
    // period, and leaving it out made the cards read 0 beside a table that had
    // the right numbers.
    const payrollByEmployee = new Map<
      string,
      {
        employeeId: string;
        code: string;
        name: string;
        nameAr: string | null;
        department: string | null;
        jobTitle: string | null;
        gross: number;
        deductions: number;
        net: number;
        employerCost: number;
        bonuses: number;
        penalties: number;
        advances: number;
        loans: number;
        runs: number;
      }
    >();

    for (const run of payrollCostRuns) {
      for (const item of run.Items) {
        const emp = item.Employee;
        const key = item.employeeId;
        const row = payrollByEmployee.get(key) ?? {
          employeeId: key,
          code: emp?.code ?? "—",
          name: emp?.fullName ?? "—",
          nameAr: emp?.fullNameAr ?? null,
          department: emp?.Department?.nameAr || emp?.Department?.name || null,
          jobTitle: emp?.JobTitle?.titleAr || emp?.JobTitle?.title || null,
          gross: 0,
          deductions: 0,
          net: 0,
          employerCost: 0,
          bonuses: 0,
          penalties: 0,
          advances: 0,
          loans: 0,
          runs: 0,
        };
        row.gross = round2(row.gross + (item.grossSalary || 0));
        row.deductions = round2(row.deductions + (item.totalDeductions || 0));
        row.net = round2(row.net + (item.netSalary || 0));
        row.employerCost = round2(
          row.employerCost +
            (item.grossSalary || 0) +
            (item.companyInsuranceAmount || 0) -
            (item.penaltiesAmount || 0) -
            (item.absenceAmount || 0) -
            (item.lateAmount || 0),
        );
        row.bonuses = round2(row.bonuses + (item.bonusesAmount || 0));
        row.penalties = round2(row.penalties + (item.penaltiesAmount || 0));
        row.advances = round2(row.advances + (item.advancesAmount || 0));
        row.loans = round2(row.loans + (item.loansAmount || 0));
        row.runs += 1;
        payrollByEmployee.set(key, row);
      }
    }

    const payrollEmployees = [...payrollByEmployee.values()].sort(
      (a, b) => b.employerCost - a.employerCost,
    );

    const payrollRunsSummary = payrollRuns.map((r) => ({
      id: r.id,
      month: r.Period.month,
      year: r.Period.year,
      status: r.status,
      employeeCount: r.employeeCount,
      totalGross: r.totalGross,
      totalDeductions: r.totalDeductions,
      totalNet: r.totalNet,
      totalCompanyInsurance: r.totalCompanyInsurance,
      totalBonuses: r.totalBonuses,
      totalPenalties: r.totalPenalties,
      totalAdvances: r.totalAdvances,
      totalLoanInstallments: r.totalLoanInstallments,
      totalTax: r.totalTax,
      employerCost: employerCostOfRun(r),
      totalPaid: r.totalPaid,
      disbursedAt: r.disbursedAt,
      disbursementMethod: r.disbursementMethod,
    }));

    const sumBy = <T extends Record<string, unknown>>(rows: T[], pick: (row: T) => number) =>
      round2(rows.reduce((sum, row) => sum + (pick(row) || 0), 0));

    const activeAdvances = employeeAdvances.filter((a) => a.status !== "REJECTED");
    const activeLoans = employeeLoans.filter((l) => l.status !== "REJECTED");
    const activeBonuses = employeeBonuses.filter((b) => b.status !== "REJECTED");
    const activePenalties = employeePenalties.filter((p) => p.status !== "REJECTED");

    const advancesTotal = sumBy(activeAdvances, (a) => a.amount);
    const advancesPending = sumBy(
      activeAdvances.filter((a) => (a.status === "PENDING" || a.status === "APPROVED") && !a.payrollItemId),
      (a) => a.amount,
    );
    const loansTotal = sumBy(activeLoans, (l) => l.totalAmount);
    const loansOutstanding = sumBy(
      activeLoans.filter((l) => l.status === "APPROVED" || l.status === "DEDUCTING"),
      (l) => l.totalAmount,
    );
    const bonusesTotal = sumBy(activeBonuses, (b) => b.amount);
    const penaltiesTotal = sumBy(activePenalties, (p) => p.amount);

    // Money that actually left the company for staff, inside the range.
    const disbursedOn = (value: Date | null) => {
      if (!value) return false;
      if (from && value < from) return false;
      if (to && value > to) return false;
      return true;
    };

    const salariesPaid = round2(
      payrollRuns
        .filter((r) => disbursedOn(r.disbursedAt))
        .reduce((sum, r) => sum + (r.totalPaid || 0), 0),
    );
    const advancesDisbursed = round2(
      employeeAdvances
        .filter((a) => disbursedOn(a.disbursedAt))
        .reduce((sum, a) => sum + (a.amount || 0), 0),
    );
    const loansDisbursed = round2(
      employeeLoans
        .filter((l) => disbursedOn(l.disbursedAt))
        .reduce((sum, l) => sum + (l.totalAmount || 0), 0),
    );

    // ─────────────────────────────────────────────────────────
    // INCOME STATEMENT (قائمة الدخل)
    // revenue − cost of purchases − expenses − sales returns
    // + net settlements for profit (signed: ADDITION increases profit, SUBTRACTION reduces it)
    // − payroll cost (the employer's real cost of the staff)
    //
    // Purchase returns are NOT added separately here: returning goods reduces the
    // purchase order total (which lowers purchases cost) and refunds cash via the
    // settlement — the two cancel, keeping the purchase return profit-neutral.
    // ─────────────────────────────────────────────────────────
    // ─────────────────────────────────────────────────────────
    // COST OF GOODS SOLD — read from the books, not from purchases.
    //
    // The system keeps a perpetual inventory: a purchase debits المخزون and a
    // sale moves its cost out of المخزون into تكلفة البضاعة المباعة. Charging
    // the whole purchases total to profit as well counted the same goods twice:
    // once when bought and again when sold. The cost of what was actually sold
    // is the 5001 account; purchases only become cost when the goods leave.
    // A company with no such entries (no inventory accounting yet) falls back
    // to the purchases total so the statement is not silently empty.
    // ─────────────────────────────────────────────────────────
    // Revenue net of the VAT the customer paid: the tax is collected for the
    // tax authority and is not profit, so it gets its own line.
    const totalSalesTax = round2(
      salesOrders.reduce((sum, o) => {
        const total = Number(o.total) || 0;
        const rate = Math.max(0, Number(o.taxRate) || 0);
        if (total <= 0 || rate <= 0) return sum;
        return sum + (total - total / (1 + rate / 100));
      }, 0),
    );
    const salesRevenueNet = round2(totalSales - totalSalesTax);

    // Cost of the goods actually sold, from the books (5001) — the same rule the
    // companies screen and the monthly report follow, so one month cannot show
    // two profits. Purchases are inventory, not expense: they become cost when
    // the goods leave. `ledgerCogsAvailable` is what decides, never the size of
    // the balance: a month whose 5001 is zero or negative still has its cost.
    const cogsAccounts = await prisma.account.findMany({
      where: {
        companyId: id,
        OR: [{ code: "5001" }, { name: { contains: "تكلفة البضاعة", mode: "insensitive" } }],
      },
      select: { id: true },
    });
    const cogsLedger = cogsAccounts.length
      ? await prisma.journalEntryItem.aggregate({
          where: {
            accountId: { in: cogsAccounts.map((a) => a.id) },
            journalEntry: {
              companyId: id,
              ...(from || to
                ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
                : {}),
            },
          },
          _sum: { debit: true, credit: true },
        })
      : null;
    const cogsFromLedger = round2((cogsLedger?._sum.debit ?? 0) - (cogsLedger?._sum.credit ?? 0));
    const profitSplit = computeGrossProfit({
      salesRevenueNet,
      cogsFromLedger,
      totalPurchases,
      purchaseShippingCost,
      salesReturns,
      ledgerCogsAvailable: cogsAccounts.length > 0,
    });
    const costOfGoodsSold = profitSplit.costOfGoodsSold;
    const grossProfit = profitSplit.grossProfit;

    // Purchase-return refunds are recorded as settlements so the cash comes
    // back, but refunding goods you bought is profit-neutral.
    const purchaseReturnSettlementTotal = settlements
      .filter((s) => s.status === "VERIFIED" && s.reason?.includes("مرتجع مشتريات"))
      .reduce((sum, s) => sum + settlementSignedValue(s), 0);
    const totalSettlementsForProfit = round2(totalSettlements - purchaseReturnSettlementTotal);

    const netProfit =
      grossProfit -
      totalExpenses +
      totalSettlementsForProfit -
      payrollCost;

    // ─────────────────────────────────────────────────────────
    // TREASURY CASH MOVEMENTS (أذون الخزينة غير المحسوبة في البنود الأخرى)
    // Exclude reversed pairs, internal transfers, and records already counted
    // under Settlements, Expenses, Advances, or Loans to prevent double-counting.
    // ─────────────────────────────────────────────────────────
    const reversedTreasuryIds = new Set(
      treasuryTxs
        .map((t) => t.reversedTransactionId)
        .filter((tid): tid is string => Boolean(tid)),
    );
    const activeTreasuryTxs = treasuryTxs.filter(
      (t) =>
        !t.reversedTransactionId &&
        !reversedTreasuryIds.has(t.id) &&
        t.voucherType !== "TRANSFER",
    );

    // ─────────────────────────────────────────────────────────
    // CASH POSITION — one source: the posted vouchers of the company's own
    // boxes, the same rows the treasury statement reads.
    //
    // The old builder added the cash sales read from the orders on top of the
    // receipts that already contained that same cash, and added the purchase
    // payments on top of the supplier vouchers that paid them. December showed
    // 2,006,402 of cash in for a month that took in 1,004,626, and the report
    // sat 1,400 away from the statement because it classified by module while
    // the statement classified by voucher. Every line below is a group of
    // vouchers, so the lines add up to the totals and the totals match the
    // statement to the pound.
    // ─────────────────────────────────────────────────────────
    const cashMovements = treasuries.length
      ? await prisma.treasuryTransaction.findMany({
          where: {
            treasuryId: { in: treasuries.map((treasury) => treasury.id) },
            status: "POSTED",
            isDeleted: false,
            ...(from || to
              ? { transactionDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
              : {}),
          },
          select: {
            id: true,
            reversedTransactionId: true,
            direction: true,
            amount: true,
            voucherType: true,
            partyType: true,
            expenseId: true,
            supplierPaymentId: true,
            settlementId: true,
            advanceId: true,
            loanId: true,
            employeePaymentKind: true,
            transferGroupId: true,
          },
        })
      : [];

    type CashMovement = (typeof cashMovements)[number];
    const netIn = (predicate: (movement: CashMovement) => boolean) =>
      round2(
        cashMovements
          .filter(predicate)
          .reduce(
            (sum, movement) => sum + (movement.direction === "IN" ? movement.amount : -movement.amount),
            0,
          ),
      );
    const netOut = (predicate: (movement: CashMovement) => boolean) =>
      round2(
        cashMovements
          .filter(predicate)
          .reduce(
            (sum, movement) => sum + (movement.direction === "OUT" ? movement.amount : -movement.amount),
            0,
          ),
      );
    const isTransfer = (movement: CashMovement) => Boolean(movement.transferGroupId);
    const isReceipt = (movement: CashMovement) =>
      movement.voucherType === "RECEIPT" && !movement.settlementId && !isTransfer(movement);
    const isPayment = (movement: CashMovement) =>
      movement.voucherType === "PAYMENT" && !isTransfer(movement);

    // In
    const settlementsVerified = netIn((movement) => Boolean(movement.settlementId));
    const cashSalesReceipts = netIn((movement) => isReceipt(movement) && movement.partyType === "CUSTOMER");
    const treasuryReceipts = netIn((movement) => isReceipt(movement) && movement.partyType !== "CUSTOMER");
    const transfersIn = netIn((movement) => isTransfer(movement) && movement.direction === "IN");

    // Out
    const cashExpenses = netOut((movement) => Boolean(movement.expenseId));
    const cashPurchasePayments = netOut((movement) => Boolean(movement.supplierPaymentId));
    const cashSalariesPaid = netOut((movement) => movement.employeePaymentKind === "SALARY");
    const cashAdvancesPaid = netOut(
      (movement) => movement.employeePaymentKind === "ADVANCE" || Boolean(movement.advanceId),
    );
    const cashLoansPaid = netOut(
      (movement) => movement.employeePaymentKind === "LOAN" || Boolean(movement.loanId),
    );
    const transfersOut = netOut((movement) => isTransfer(movement) && movement.direction === "OUT");
    const treasuryPayments = netOut(
      (movement) =>
        isPayment(movement) &&
        !movement.expenseId &&
        !movement.supplierPaymentId &&
        !movement.advanceId &&
        !movement.loanId &&
        !movement.employeePaymentKind,
    );

    const cashIn = round2(settlementsVerified + cashSalesReceipts + treasuryReceipts + transfersIn);
    const cashOut = round2(
      cashExpenses +
        cashPurchasePayments +
        cashSalariesPaid +
        cashAdvancesPaid +
        cashLoansPaid +
        treasuryPayments +
        transfersOut,
    );
    const netCash = round2(cashIn - cashOut);

    // The same movements, unsigned, for the treasury block below: what the box
    // took in and paid out in the period, and what it holds now.
    // A voucher and its reversal are one movement that was undone, not two
    // movements: the summary figures leave the pair out so a month where
    // everything was reversed reads 0/0 here, on the treasury cards and in the
    // cash-position report. The statement still lists both rows, because it is
    // the ledger of what happened.
    const reversedCashIds = new Set(
      cashMovements
        .map((movement) => movement.reversedTransactionId)
        .filter((id): id is string => Boolean(id)),
    );
    const activeCashMovements = cashMovements.filter(
      (movement) => !movement.reversedTransactionId && !reversedCashIds.has(movement.id),
    );
    const treasuryTotalIn = round2(
      activeCashMovements.filter((m) => m.direction === "IN").reduce((sum, m) => sum + m.amount, 0),
    );
    const treasuryTotalOut = round2(
      activeCashMovements.filter((m) => m.direction === "OUT").reduce((sum, m) => sum + m.amount, 0),
    );
    const treasuryOwnBalance = round2(
      treasuries.reduce((sum, treasury) => sum + (treasury.currentBalance || 0), 0),
    );

    // ─────────────────────────────────────────────────────────
    // MONTHLY BREAKDOWN
    // ─────────────────────────────────────────────────────────
    const monthlyDataMap: Record<string, MonthlyData> = {};

    if (!from && !to) {
      const now = new Date();
      for (let i = 11; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        monthlyDataMap[key] = { month: key, sales: 0, purchases: 0, expenses: 0, settlements: 0 };
      }
    }

    const bucket = (key: string): MonthlyData => {
      if (!monthlyDataMap[key]) {
        monthlyDataMap[key] = { month: key, sales: 0, purchases: 0, expenses: 0, settlements: 0 };
      }
      return monthlyDataMap[key];
    };
    const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

    for (const order of salesOrders) bucket(monthKey(new Date(order.orderDate))).sales += order.total || 0;
    for (const order of purchaseOrders) bucket(monthKey(new Date(order.orderDate))).purchases += order.total || 0;
    for (const expense of expenses) bucket(monthKey(new Date(expense.date))).expenses += expense.amount || 0;
    for (const settlement of settlements) bucket(monthKey(new Date(settlement.createdAt))).settlements += settlementSignedValue(settlement);

    const monthlyData = Object.values(monthlyDataMap).sort((a, b) => a.month.localeCompare(b.month));

    return NextResponse.json({
      company,
      from: fromParam || null,
      to: toParam || null,
      sales: {
        total: totalSales,
        count: totalSalesCount,
        byPaymentMethod: salesByPaymentMethod,
        orders: liveSalesOrders,
      },
      purchases: {
        total: totalPurchases,
        count: totalPurchasesCount,
        orders: purchaseOrders,
      },
      expenses: {
        total: totalExpenses,
        byCategory: expensesByCategory,
        items: expenses,
      },
      returns: {
        total: totalReturns,
        salesReturns,
        purchaseReturns,
        items: returnTransactions,
      },
      settlements: {
        total: totalSettlements,
        pending: totalSettlementsPending,
        count: settlementsCount,
        items: settlements,
      },
      customerDebt: {
        total: totalCustomerDebt,
        details: customerDebtDetails,
      },
      incomeStatement: {
        // Revenue the company earned, with the VAT the customer paid shown apart.
        salesRevenue: salesRevenueNet,
        salesTax: totalSalesTax,
        grossSales: totalSales,
        // Cost of the goods actually sold (5001). Purchases are inventory, not
        // expense, and stay on their own line for whoever wants the cash view.
        costOfGoodsSold,
        cogsSource: profitSplit.cogsSource,
        purchasesCost: totalPurchases,
        purchaseShippingCost: profitSplit.shippingSeparate,
        salesReturns,
        purchaseReturns,
        grossProfit,
        expenses: totalExpenses,
        settlementsCollected: totalSettlementsForProfit,
        payrollCost,
        netProfit,
      },
      cashPosition: {
        // Every line is a group of posted treasury vouchers, so the lines add
        // up to the two totals and the totals match the treasury statement.
        cashIn,
        cashOut,
        netCash,
        settlementsVerified,
        cashFromSales: cashSalesReceipts,
        treasuryReceipts,
        transfersIn,
        expenses: cashExpenses,
        cashForPurchases: cashPurchasePayments,
        salariesPaid: cashSalariesPaid,
        advancesDisbursed: cashAdvancesPaid,
        loansDisbursed: cashLoansPaid,
        treasuryPayments,
        transfersOut,
      },
      treasury: {
        ownBalance: treasuryOwnBalance,
        totalIn: treasuryTotalIn,
        totalOut: treasuryTotalOut,
        netFlow: round2(treasuryTotalIn - treasuryTotalOut),
        treasuries,
        transactions: activeTreasuryTxs,
      },
      hr: {
        headcount,
        payrollCost,
        // Same runs as the table and the income-statement line above, so the
        // cards and the rows they summarise can never disagree.
        totals: {
          gross: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalGross || 0), 0)),
          deductions: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalDeductions || 0), 0)),
          net: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalNet || 0), 0)),
          bonuses: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalBonuses || 0), 0)),
          penalties: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalPenalties || 0), 0)),
          advancesRecovered: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalAdvances || 0), 0)),
          loansRecovered: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalLoanInstallments || 0), 0)),
          companyInsurance: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalCompanyInsurance || 0), 0)),
          tax: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalTax || 0), 0)),
          employerCost: payrollCost,
          paid: round2(payrollCostRuns.reduce((sum, r) => sum + (r.totalPaid || 0), 0)),
        },
        runs: payrollRunsSummary,
        employees: payrollEmployees,
        advances: {
          total: advancesTotal,
          pending: advancesPending,
          disbursed: advancesDisbursed,
          count: employeeAdvances.length,
          items: employeeAdvances.map((a) => ({
            id: a.id,
            employeeId: a.employeeId,
            employeeName: a.Employee?.fullNameAr || a.Employee?.fullName || "—",
            amount: a.amount,
            status: a.status,
            requestDate: a.requestDate,
            disbursedAt: a.disbursedAt,
            reason: a.reason,
          })),
        },
        loans: {
          total: loansTotal,
          outstanding: loansOutstanding,
          disbursed: loansDisbursed,
          count: employeeLoans.length,
          items: employeeLoans.map((l) => ({
            id: l.id,
            employeeId: l.employeeId,
            employeeName: l.Employee?.fullNameAr || l.Employee?.fullName || "—",
            totalAmount: l.totalAmount,
            monthlyAmount: l.monthlyAmount,
            installmentCount: l.installmentCount,
            status: l.status,
            startDate: l.startDate,
            disbursedAt: l.disbursedAt,
            reason: l.reason,
          })),
        },
        bonuses: {
          total: bonusesTotal,
          count: employeeBonuses.length,
          items: employeeBonuses.map((b) => ({
            id: b.id,
            employeeId: b.employeeId,
            employeeName: b.Employee?.fullNameAr || b.Employee?.fullName || "—",
            title: b.title,
            amount: b.amount,
            status: b.status,
            targetMonth: b.targetMonth,
            targetYear: b.targetYear,
          })),
        },
        penalties: {
          total: penaltiesTotal,
          count: employeePenalties.length,
          items: employeePenalties.map((p) => ({
            id: p.id,
            employeeId: p.employeeId,
            employeeName: p.Employee?.fullNameAr || p.Employee?.fullName || "—",
            title: p.title,
            amount: p.amount,
            status: p.status,
            targetMonth: p.targetMonth,
            targetYear: p.targetYear,
            reason: p.reason,
          })),
        },
      },
      netProfit,
      monthlyData,
    });
  } catch (error) {
    console.error("[companies/report] GET failed:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
