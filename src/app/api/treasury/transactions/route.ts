import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { parseDayStart, parseDayEnd } from "@/lib/date-input";
import { orderByOf, resolveSort } from "@/lib/list-sort";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  canActInTreasuryCompany,
  resolveTreasuryListScope,
  resolveTreasuryTargetCompany,
} from "@/lib/company-scope";
import {
  TreasuryError,
  postTreasuryTransaction,
  postTreasuryTransfer,
} from "@/lib/treasury";
import type {
  TreasuryEmployeePaymentKind,
  TreasuryPartyType,
  TreasuryVoucherType,
} from "@/generated/prisma/client";
import { formatEgyptDateISO, parseEgyptDateTimeLocal } from "@/lib/datetime";
import { formatNumberAr } from "@/lib/format-number";
import { isPartyOfAnotherCompany, type PartyScopeClient } from "@/lib/treasury-party-scope";

const PARTY_TYPES = [
  "CUSTOMER",
  "SUPPLIER",
  "EXPENSE",
  "ENGINEER",
  "EMPLOYEE",
  "INVESTOR",
  "MAINTENANCE_CONTRACT",
  "RENTAL",
  "SETTLEMENT",
  "WORKSHOP",
  "OTHER",
] as const;
const EMPLOYEE_PAYMENT_KINDS = ["SALARY", "ADVANCE", "LOAN"] as const;
const VOUCHER_TYPES = ["RECEIPT", "PAYMENT", "TRANSFER"] as const;

/** The columns the ledger can be ordered by. */
const TREASURY_SORT_FIELDS = ["transactionDate", "amount", "voucherNumber", "createdAt", "status"] as const;

async function GET__raw(request: Request) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { searchParams } = new URL(request.url);
  const scope = resolveTreasuryListScope(
    user,
    searchParams.get("companyId") ?? searchParams.get("company"),
  );
  if (scope.forbidden) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }
  const treasuryId = searchParams.get("treasuryId");
  const voucherType = searchParams.get("voucherType");
  const direction = searchParams.get("direction");
  const partyType = searchParams.get("partyType");
  if (partyType && !PARTY_TYPES.includes(partyType as TreasuryPartyType)) {
    return NextResponse.json({ error: "نوع الطرف غير صالح", code: "INVALID_PARTY_TYPE" }, { status: 400 });
  }
  const search = searchParams.get("search")?.trim();
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");
  const includeDeleted = searchParams.get("includeDeleted") === "true";
  // Links from a customer or a supplier land here with their id.
  const customerFilter = (searchParams.get("customer") ?? "").trim();
  const supplierFilter = (searchParams.get("supplier") ?? "").trim();
  const requestedLimit = Number(searchParams.get("pageSize") ?? searchParams.get("limit") ?? 50);
  const limit = Math.min(Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.floor(requestedLimit) : 50, 500);
  const page = Math.max(1, Math.floor(Number(searchParams.get("page") ?? 1)) || 1);

  // UTC, like the report: one timezone for every period boundary so a list does
  // not change shape when the app runs on a host in another offset.
  const from = parseDayStart(fromParam);
  const to = parseDayEnd(toParam);

  const where: Record<string, unknown> = {
    ...(includeDeleted ? {} : { isDeleted: false }),
    ...(scope.companyIds
      ? scope.companyIds.length === 1
        ? { companyId: scope.companyIds[0] }
        : { companyId: { in: scope.companyIds } }
      : {}),
    ...(treasuryId ? { treasuryId } : {}),
    ...(voucherType && ["RECEIPT", "PAYMENT", "TRANSFER"].includes(voucherType) ? { voucherType } : {}),
    ...(direction && ["IN", "OUT"].includes(direction) ? { direction } : {}),
    ...(partyType ? { partyType } : {}),
    ...(customerFilter ? { customerId: customerFilter } : {}),
    ...(supplierFilter ? { supplierId: supplierFilter } : {}),
    ...(from || to
      ? {
          transactionDate: {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          },
        }
      : {}),
    ...(search
      ? {
          OR: [
            { voucherNumber: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
            { customer: { name: { contains: search, mode: "insensitive" } } },
            { supplier: { name: { contains: search, mode: "insensitive" } } },
            { employee: { OR: [{ fullName: { contains: search, mode: "insensitive" } }, { fullNameAr: { contains: search, mode: "insensitive" } }] } },
            { investor: { name: { contains: search, mode: "insensitive" } } },
            { contract: { contractNumber: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  // Which originals have been reversed. This used to read every reversal in the
  // database on every request, whatever company the reader was in, and then ship
  // the whole list back as a NOT IN — so the query grew with the book and a
  // company-scoped reader paid for other companies' vouchers. It now asks only
  // about the companies in scope, which is the same answer for the same reader.
  // The schema stores the reversal as a plain unique column, not a relation, so
  // there is no NOT EXISTS form to use without adding a foreign key.
  const reversedScope = scope.companyIds
    ? scope.companyIds.length === 1
      ? { companyId: scope.companyIds[0] }
      : { companyId: { in: scope.companyIds } }
    : {};
  const reversedRows = typeof prisma.treasuryTransaction.findMany === "function"
    ? await prisma.treasuryTransaction.findMany({
        where: { reversedTransactionId: { not: null }, isDeleted: false, ...reversedScope },
        select: { reversedTransactionId: true },
      })
    : [];
  const reversedOriginalIds = reversedRows
    .map((r) => r.reversedTransactionId)
    .filter((id): id is string => Boolean(id));
  const summaryWhere: Record<string, unknown> = {
    ...where,
    status: "POSTED",
    voucherType: { not: "TRANSFER" },
    // The cards above the table add up the treasuries the page shows, which are
    // the active ones. The summary used to count every voucher, including those
    // of a deactivated treasury, so the two totals on the same screen differed
    // by exactly that treasury's balance. Scope it to the same set.
    treasury: { isActive: true },
    reversedTransactionId: null,
    ...(reversedOriginalIds.length ? { id: { notIn: reversedOriginalIds } } : {}),
  };

  // Only the fields the treasury table and its edit dialog render. The row used
  // to come back whole, with every id column and every timestamp, which made a
  // 100-row page 154 KB of JSON.
  const rowSelect = {
    id: true,
    voucherNumber: true,
    companyId: true,
    treasuryId: true,
    direction: true,
    voucherType: true,
    status: true,
    amount: true,
    currency: true,
    balanceAfter: true,
    transactionDate: true,
    description: true,
    partyType: true,
    // Which company a shared-treasury movement was for, so the row can say
    // whose money this was without the reader opening the voucher.
    beneficiaryCompanyId: true,
    reversedTransactionId: true,
    employeePaymentKind: true,
    isDeleted: true,
    deleteReason: true,
    deletedAt: true,
    deletedBy: true,
    editedAt: true,
    editedBy: true,
    // companyId is null on the shared treasury: the row shows that instead of
    // the posting company's name, which is not whose money it is.
    treasury: { select: { id: true, name: true, code: true, type: true, currency: true, companyId: true } },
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

  // One grouped scan for the two totals instead of two aggregates over the same
  // rows: same filter, same rows, summed by direction instead of twice over the
  // whole set. The figures are the same by construction — every row has exactly
  // one direction, so the IN and OUT sums are the same two sums as before.
  // The list is one page at a time: the table used to load the first 100 rows
  // and call that the ledger, with no way to reach the rest.
  // The order travels with the request and applies to the whole ledger, not to
  // the page in hand; only a column this list offers is accepted.
  const sort = resolveSort(searchParams, TREASURY_SORT_FIELDS, { field: "transactionDate", dir: "desc" });
  const orderBy = orderByOf(sort, {
    transactionDate: { transactionDate: "desc" },
    amount: { amount: "desc" },
    voucherNumber: { voucherNumber: "desc" },
    createdAt: { createdAt: "desc" },
    status: { status: "desc" },
  });

  const [transactions, byDirection, total] = await Promise.all([
    prisma.treasuryTransaction.findMany({
      where,
      select: rowSelect,
      orderBy: [orderBy, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.treasuryTransaction.groupBy({
      by: ["direction"],
      where: summaryWhere,
      _sum: { amount: true },
    }),
    prisma.treasuryTransaction.count({ where }),
  ]);

  const txIds = transactions.map((t) => t.id);
  const reversals = txIds.length && typeof prisma.treasuryTransaction.findMany === "function"
    ? await prisma.treasuryTransaction.findMany({
        where: { reversedTransactionId: { in: txIds }, isDeleted: false },
        select: { reversedTransactionId: true, voucherNumber: true },
      })
    : [];
  const reversalMap = new Map(reversals.map((r) => [r.reversedTransactionId, r.voucherNumber]));
  // Beneficiary names for the rows on this page, in one lookup. There is no
  // relation on the column, so they are joined here rather than per row.
  const beneficiaryIds = Array.from(
    new Set(transactions.map((t) => t.beneficiaryCompanyId).filter((id): id is string => Boolean(id))),
  );
  const beneficiaryCompanies = beneficiaryIds.length
    ? await prisma.company.findMany({
        where: { id: { in: beneficiaryIds } },
        select: { id: true, name: true, nameAr: true },
      })
    : [];
  const beneficiaryById = new Map(beneficiaryCompanies.map((c) => [c.id, c]));
  const enrichedTransactions = transactions.map((t) => ({
    ...t,
    isReversed: reversalMap.has(t.id),
    reversedByVoucherNumber: reversalMap.get(t.id) ?? null,
    beneficiaryCompany: t.beneficiaryCompanyId ? beneficiaryById.get(t.beneficiaryCompanyId) ?? null : null,
  }));

  // Shared-treasury movements posted for one company (?beneficiaryOf=). They are
  // not that company's own cash — the money sits in the shared treasury — so
  // they come back as their own block and are never added to its totals.
  const beneficiaryOf = (searchParams.get("beneficiaryOf") ?? "").trim();
  let beneficiary: {
    companyId: string;
    companyName: string | null;
    totalIn: number;
    totalOut: number;
    rows: Array<{
      id: string;
      voucherNumber: string;
      direction: "IN" | "OUT";
      voucherType: string;
      amount: number;
      transactionDate: Date;
      description: string;
      treasuryName: string;
    }>;
  } | null = null;
  if (beneficiaryOf) {
    const reversalsForBeneficiary = await prisma.treasuryTransaction.findMany({
      where: { beneficiaryCompanyId: beneficiaryOf, isDeleted: false, reversedTransactionId: { not: null } },
      select: { reversedTransactionId: true },
    });
    const reversedBeneficiaryIds = Array.from(
      new Set(
        reversalsForBeneficiary
          .map((row) => row.reversedTransactionId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const beneficiaryWhere = {
      beneficiaryCompanyId: beneficiaryOf,
      isDeleted: false,
      status: "POSTED" as const,
      treasury: { companyId: null },
      reversedTransactionId: null as null,
      ...(reversedBeneficiaryIds.length ? { id: { notIn: reversedBeneficiaryIds } } : {}),
    };
    const [beneficiaryRows, beneficiaryTotals, beneficiaryCompany] = await Promise.all([
      prisma.treasuryTransaction.findMany({
        where: beneficiaryWhere,
        select: {
          id: true,
          voucherNumber: true,
          direction: true,
          voucherType: true,
          amount: true,
          transactionDate: true,
          description: true,
          treasury: { select: { name: true } },
        },
        orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
        take: 100,
      }),
      prisma.treasuryTransaction.groupBy({
        by: ["direction"],
        where: beneficiaryWhere,
        _sum: { amount: true },
      }),
      prisma.company.findUnique({ where: { id: beneficiaryOf }, select: { name: true, nameAr: true } }),
    ]);
    const beneficiarySum = (direction: "IN" | "OUT") =>
      Number(beneficiaryTotals.find((row) => row.direction === direction)?._sum?.amount ?? 0);
    beneficiary = {
      companyId: beneficiaryOf,
      companyName: beneficiaryCompany?.nameAr || beneficiaryCompany?.name || null,
      totalIn: beneficiarySum("IN"),
      totalOut: beneficiarySum("OUT"),
      rows: beneficiaryRows.map((row) => ({
        id: row.id,
        voucherNumber: row.voucherNumber,
        direction: row.direction,
        voucherType: row.voucherType,
        amount: row.amount,
        transactionDate: row.transactionDate,
        description: row.description,
        treasuryName: row.treasury?.name ?? "",
      })),
    };
  }

  const sumFor = (direction: "IN" | "OUT") =>
    Number(byDirection.find((row) => row.direction === direction)?._sum?.amount ?? 0);
  const totalIn = sumFor("IN");
  const totalOut = sumFor("OUT");

  return NextResponse.json({
    transactions: enrichedTransactions,
    page,
    pageSize: limit,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
    summary: {
      totalIn,
      totalOut,
      netFlow: totalIn - totalOut,
    },
    beneficiary,
  });
}

async function POST__raw(request: Request) {
  // Receipts and payments have their own pages in the matrix now, so each
  // voucher is checked against the screen it belongs to. A role that may open
  // the treasury but was never granted «صرف نقدية» can no longer post one.
  const treasuryActor = await requireAction("treasury", "add");
  const receiptActor = treasuryActor ? null : await requireAction("cashReceipt", "add");
  const paymentActor = treasuryActor || receiptActor ? null : await requireAction("cashPayment", "add");
  const actor = treasuryActor ?? receiptActor ?? paymentActor;
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  try {
    const body = await request.json();
    const companyId = resolveTreasuryTargetCompany(
      actor,
      typeof body.companyId === "string" ? body.companyId : null,
    );

    if (!companyId) {
      return NextResponse.json(
        { error: "يجب تحديد الشركة", code: "COMPANY_REQUIRED" },
        { status: 400 },
      );
    }
    if (!canActInTreasuryCompany(actor, companyId)) {
      return NextResponse.json(
        { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
        { status: 403 },
      );
    }

    const voucherType = body.voucherType as TreasuryVoucherType;
    if (!VOUCHER_TYPES.includes(voucherType)) {
      return NextResponse.json({ error: "نوع الإذن غير صالح", code: "INVALID_VOUCHER_TYPE" }, { status: 400 });
    }
    // The page the voucher belongs to decides whether this person may post it:
    // a treasury grant is not a receipt grant, and a receipt grant is not a
    // payment one.
    const voucherPage = voucherType === "RECEIPT" ? "cashReceipt" : voucherType === "PAYMENT" ? "cashPayment" : "treasury";
    if (voucherPage !== "treasury" && !(await requireAction(voucherPage, "add"))) {
      return NextResponse.json(
        {
          error:
            voucherPage === "cashReceipt"
              ? "لا تملك صلاحية تسجيل استلام نقدية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام."
              : "لا تملك صلاحية تسجيل صرف نقدية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.",
          code: "FORBIDDEN",
        },
        { status: 403 },
      );
    }

    const txDate = (() => {
      if (!body.transactionDate) return new Date();
      const rawDate = String(body.transactionDate).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        const now = new Date();
        const todayStr = formatEgyptDateISO(now);
        if (rawDate === todayStr) return now;
        return parseEgyptDateTimeLocal(`${rawDate}T12:00`);
      }
      if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawDate)) return parseEgyptDateTimeLocal(rawDate);
      return new Date(body.transactionDate);
    })();
    if (Number.isNaN(txDate.getTime())) {
      return NextResponse.json({ error: "تاريخ الحركة غير صالح", code: "INVALID_DATE" }, { status: 400 });
    }

    // A voucher dated in the future is a real document — a post-dated cheque, a
    // payment agreed for next month — so it is not refused. It is asked about,
    // because it also takes its number from that year's series: one typo in the
    // year and the treasury's numbering jumps to 2030, and every voucher after
    // it carries a number from a year that has not started.
    const todayEgypt = formatEgyptDateISO(new Date());
    const voucherDateEgypt = formatEgyptDateISO(txDate);
    if (voucherDateEgypt > todayEgypt && body.confirmFutureDate !== true && body.confirmWarnings !== true) {
      return NextResponse.json(
        {
          error: `تاريخ السند ${voucherDateEgypt} في المستقبل (النهارده ${todayEgypt}). السند هيتسجل بتاريخ مستقبلي ورقمه هيكون من سلسلة سنة ${voucherDateEgypt.slice(0, 4)}. أكّد إن ده مقصود قبل الحفظ.`,
          code: "FUTURE_DATE_CONFIRM_REQUIRED",
          field: "transactionDate",
          futureDate: voucherDateEgypt,
          today: todayEgypt,
        },
        { status: 409 },
      );
    }

    const allowNegativeOverride = Boolean(body.allowNegativeOverride);
    // Overdraft acceptance travels with the payment: the confirmation and the
    // reason are both required before money leaves a treasury it cannot cover.
    const confirmInsufficientBalance = body.confirmInsufficientBalance === true;
    const insufficientBalanceReason =
      typeof body.insufficientBalanceReason === "string" ? body.insufficientBalanceReason : undefined;
    const clientRequestId =
      typeof body.clientRequestId === "string" && body.clientRequestId.trim()
        ? body.clientRequestId.trim().slice(0, 120)
        : null;

    let loanStartDate: Date | null = null;
    if (body.loanStartDate) {
      const parsedLoanStart = new Date(body.loanStartDate);
      if (Number.isNaN(parsedLoanStart.getTime())) {
        return NextResponse.json({ error: "تاريخ بداية القرض غير صالح", code: "INVALID_DATE" }, { status: 400 });
      }
      loanStartDate = parsedLoanStart;
    }

    const deductMonth =
      body.deductMonth !== undefined && body.deductMonth !== null && body.deductMonth !== ""
        ? Number(body.deductMonth)
        : null;
    const deductYear =
      body.deductYear !== undefined && body.deductYear !== null && body.deductYear !== ""
        ? Number(body.deductYear)
        : null;
    const installmentCount =
      body.installmentCount !== undefined && body.installmentCount !== null && body.installmentCount !== ""
        ? Number(body.installmentCount)
        : null;

    if (voucherType === "TRANSFER") {
      if (!body.fromTreasuryId || !body.toTreasuryId) {
        return NextResponse.json(
          { error: "يجب تحديد الخزينة المحول منها والمحول إليها", code: "TRANSFER_TREASURIES_REQUIRED" },
          { status: 400 },
        );
      }

      const result = await auditTransaction(
        (tx) =>
          postTreasuryTransfer(tx, {
            companyId,
            fromTreasuryId: body.fromTreasuryId,
            toTreasuryId: body.toTreasuryId,
            amount: Number(body.amount),
            transactionDate: txDate,
            description: body.description,
            createdBy: actor.id,
            allowNegativeOverride,
            confirmInsufficientBalance,
            insufficientBalanceReason,
          }),
        { timeout: 20000 },
      );
      return NextResponse.json(result, { status: 201 });
    }

    const direction = voucherType === "RECEIPT" ? "IN" : "OUT";
    const requestedPartyType = body.partyType || "OTHER";
    if (!PARTY_TYPES.includes(requestedPartyType)) {
      return NextResponse.json({ error: "نوع الطرف غير صالح", code: "INVALID_PARTY_TYPE" }, { status: 400 });
    }
    const partyType = requestedPartyType as TreasuryPartyType;
    const status = body.status === "PENDING" ? "PENDING" : "POSTED";

    // The picker only offers this company's parties. The endpoint is reachable
    // without it, so a party of another company is refused here instead of
    // posting the movement to the wrong company's books.
    if (await isPartyOfAnotherCompany(prisma as unknown as PartyScopeClient, companyId, partyType, body)) {
      return NextResponse.json(
        {
          error: "الجهة المختارة لا تنتمي إلى الشركة المحددة. اختر جهة من نفس الشركة أو غيّر الشركة.",
          code: "PARTY_COMPANY_MISMATCH",
        },
        { status: 400 },
      );
    }

    const rawEmployeePaymentKind = body.employeePaymentKind;
    if (
      rawEmployeePaymentKind !== undefined &&
      rawEmployeePaymentKind !== null &&
      rawEmployeePaymentKind !== "" &&
      !EMPLOYEE_PAYMENT_KINDS.includes(rawEmployeePaymentKind)
    ) {
      return NextResponse.json(
        { error: "نوع مدفوعات الموظف غير صالح", code: "INVALID_EMPLOYEE_PAYMENT_KIND" },
        { status: 400 },
      );
    }
    const employeePaymentKind = (rawEmployeePaymentKind || null) as TreasuryEmployeePaymentKind | null;
    const txAmount = Number(body.amount);
    const confirmWarnings = Boolean(body.confirmWarnings);

    if (!confirmWarnings && Number.isFinite(txAmount) && txAmount > 0) {
      if (voucherType === "RECEIPT" && partyType === "SUPPLIER" && body.supplierId && typeof prisma.purchaseOrder?.aggregate === "function" && typeof prisma.supplierPayment?.aggregate === "function") {
        const [poAgg, spAgg] = await Promise.all([
          prisma.purchaseOrder.aggregate({
            where: { supplierId: body.supplierId, companyId, status: { not: "CANCELLED" } },
            _sum: { total: true },
          }),
          prisma.supplierPayment.aggregate({
            where: { supplierId: body.supplierId, companyId },
            _sum: { amount: true },
          }),
        ]);
        const refundableCredit = Math.max(0, Math.round((Number(spAgg?._sum?.amount ?? 0) - Number(poAgg?._sum?.total ?? 0)) * 100) / 100);
        if (txAmount > refundableCredit + 0.005) {
          const msg = `مبلغ الاسترداد (${formatNumberAr(txAmount)} ج.م) يتجاوز الرصيد القابل للاسترداد من المورد (${formatNumberAr(refundableCredit)} ج.م). هل تريد المتابعة؟`;
          return NextResponse.json({ error: msg, code: "SUPPLIER_REFUND_CONFIRM_REQUIRED", warnings: [msg] }, { status: 409 });
        }
      }

      if (voucherType === "RECEIPT" && partyType === "CUSTOMER" && body.customerId && typeof prisma.customer?.findUnique === "function") {
        const cust = await prisma.customer.findUnique({ where: { id: body.customerId }, select: { remainingDebt: true } });
        if (cust) {
          const currentDebt = Math.max(0, Number(cust.remainingDebt || 0));
          if (txAmount > currentDebt + 0.005) {
            const msg = `المبلغ المحصل (${formatNumberAr(txAmount)} ج.م) أكبر من مديونية العميل (${formatNumberAr(currentDebt)} ج.م). هل تريد المتابعة وتسجيل الزيادة كرصيد دائن للعميل؟`;
            return NextResponse.json({ error: msg, code: "OVER_DEBT_CONFIRM_REQUIRED", warnings: [msg] }, { status: 409 });
          }
        }
      }

      if (voucherType === "PAYMENT" && partyType === "EMPLOYEE" && (employeePaymentKind ?? "SALARY") === "SALARY" && body.employeeId && typeof prisma.payrollItem?.findFirst === "function") {
        const accrued = await prisma.payrollItem.findFirst({
          where: {
            employeeId: body.employeeId,
            PayrollRun: {
              companyId,
              status: { in: ["CALCULATED", "APPROVED", "LOCKED"] },
              Period: { month: txDate.getMonth() + 1, year: txDate.getFullYear() },
            },
          },
          select: { netSalary: true },
        });
        if (!accrued || Number(accrued.netSalary || 0) <= 0) {
          const msg = "لا يوجد راتب مستحق مسجل لهذا الموظف في كشف الرواتب لهذه الفترة (0 ج.م). يمكنك تسجيل سلفة بدلاً من ذلك أو التأكيد للمتابعة.";
          return NextResponse.json({ error: msg, code: "NO_ACCRUED_SALARY_CONFIRM_REQUIRED", warnings: [msg] }, { status: 409 });
        }
      }
    }

    const created = await auditTransaction(
      async (tx) => {
        // The voucher is logged inside the transaction that posts it.
        claimAudit("TreasuryTransaction");
        const row = await postTreasuryTransaction(tx, {
          companyId,
          treasuryId: body.treasuryId || null,
          // Which company the movement was for, on the shared treasury only.
          beneficiaryCompanyId: typeof body.beneficiaryCompanyId === "string" && body.beneficiaryCompanyId
            ? body.beneficiaryCompanyId
            : null,
          direction,
          voucherType,
          amount: Number(body.amount),
          transactionDate: txDate,
          description: body.description,
          partyType,
          customerId: body.customerId || null,
          supplierId: body.supplierId || null,
          employeeId: body.employeeId || null,
          employeePaymentKind,
          advanceId: body.advanceId || null,
          loanId: body.loanId || null,
          deductMonth,
          deductYear,
          installmentCount,
          loanStartDate,
          investorId: body.investorId || null,
          contractId: body.contractId || null,
          expenseCategoryId: body.expenseCategoryId || null,
          expenseCategoryName: body.expenseCategoryName || null,
          clientRequestId,
          status,
          createdBy: actor.id,
          allowNegativeOverride,
          confirmInsufficientBalance,
          insufficientBalanceReason,
        });

        await recordAudit(tx, { entity: "TreasuryTransaction", entityId: row.id, action: "CREATE", after: row });

        return row;
      },
      { timeout: 20000 },
    );

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

