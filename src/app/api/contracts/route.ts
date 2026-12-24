import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import type { Prisma } from "@/generated/prisma/client";
import type { ContractType } from "@/generated/prisma/enums";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { nextContractNumber } from "@/lib/contract-number";
import { traceError } from "@/lib/prisma-errors";
import { postTreasuryTransaction, TreasuryError } from "@/lib/treasury";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { expiringContractWhere } from "@/lib/dashboard";

/**
 * Arabic type labels the contracts screen has always searched on. A search for
 * "صيانه" has to keep finding maintenance contracts now that the filtering
 * happens on the server.
 */
const SEARCHABLE_TYPE_LABELS: Record<string, string> = {
  ARCHIVE: "ارشيف",
  RENTAL: "ايجار",
  MAINTENANCE: "صيانه",
  VISIT: "زياره",
  WARRANTY: "ضمان",
  CONTRACT_REQUIRED: "مطلوب عقد",
};

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const MAX_EXPORT_PAGE_SIZE = 1_000;

/** The columns the contracts table renders — nothing else leaves the server. */
const CONTRACT_LIST_SELECT = {
  id: true,
  contractNumber: true,
  customerId: true,
  companyId: true,
  contractType: true,
  status: true,
  startDate: true,
  endDate: true,
  value: true,
  amountPaid: true,
  paymentMethod: true,
  billingCycle: true,
  notes: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  company: { select: { id: true, name: true } },
  machines: { select: { id: true, machineId: true, machine: { select: { id: true, serialNumber: true, model: true } } } },
  _count: { select: { visits: true } },
} as const;

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("contracts");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const params = new URL(request?.url ?? "http://localhost/api/contracts").searchParams;
    const q = (params.get("q") ?? "").trim();
    const statusFilter = (params.get("status") ?? "").trim();
    const typeFilter = (params.get("type") ?? "").trim();
    const quickFilter = (params.get("filter") ?? "").trim();

    // A caller that sends none of these still gets the whole list, the way every
    // other screen and the reports expect.
    const forExport = params.get("export") === "1";
    const wantsPagedList =
      forExport || params.has("page") || params.has("pageSize") || q !== "" || statusFilter !== "" || typeFilter !== "" || quickFilter !== "";

    if (!wantsPagedList) {
      const contracts = await prisma.contract.findMany({
        where: scopeCompanyId ? { companyId: scopeCompanyId } : undefined,
        include: {
          customer: true,
          company: true,
          machines: {
            include: { machine: true },
          },
          _count: {
            select: { visits: true },
          },
        },
        orderBy: { createdAt: "desc" },
      });
      return NextResponse.json(contracts);
    }

    const now = new Date();
    const and: Prisma.ContractWhereInput[] = [];
    if (typeFilter) and.push({ contractType: typeFilter as ContractType });
    // One company at a time, on top of whatever scope the reader already has:
    // an AND with a foreign company returns nothing rather than leaking it.
    const companyFilter = (params.get("companyId") ?? "").trim();
    if (companyFilter) and.push({ companyId: companyFilter });
    // "لم يبدأ" is not a stored status: it is an active contract whose start date
    // is still in the future, the same rule the screen applies.
    if (statusFilter === "NOT_STARTED") and.push({ status: "ACTIVE", startDate: { gt: now } });
    else if (statusFilter) and.push({ status: statusFilter as Prisma.ContractWhereInput["status"] });
    if (quickFilter === "active") and.push({ status: "ACTIVE", startDate: { lte: now } });
    if (quickFilter === "expired") and.push({ status: "ACTIVE", endDate: { lt: now } });
    if (quickFilter === "expiring") and.push(expiringContractWhere(now));
    if (q) {
      const matchedTypes = Object.entries(SEARCHABLE_TYPE_LABELS)
        .filter(([, label]) => label.includes(q))
        .map(([type]) => type as ContractType);
      and.push({
        OR: [
          { contractNumber: { contains: q, mode: "insensitive" } },
          { customer: { name: { contains: q, mode: "insensitive" } } },
          ...(matchedTypes.length ? [{ contractType: { in: matchedTypes } }] : []),
        ],
      });
    }
    const where: Prisma.ContractWhereInput = {
      ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
      ...(and.length ? { AND: and } : {}),
    };

    const requestedPage = Number(params.get("page"));
    const requestedSize = Number(params.get("pageSize"));
    const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;
    const pageSize = Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(Math.floor(requestedSize), forExport ? MAX_EXPORT_PAGE_SIZE : MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

    if (forExport) {
      const [total, items] = await Promise.all([
        prisma.contract.count({ where }),
        prisma.contract.findMany({
          where,
          select: {
            contractNumber: true, customer: { select: { name: true } }, contractType: true,
            status: true, value: true, startDate: true, endDate: true,
            _count: { select: { machines: true } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return NextResponse.json({ items, total, page, pageSize });
    }

    const activeWhere: Prisma.ContractWhereInput = { AND: [where, { status: "ACTIVE", startDate: { lte: now } }] };
    // One grouped scan gives the count and the value of every status, which is
    // what the four separate count/aggregate queries used to do between them.
    // "Active" on the cards is still the stricter rule — status ACTIVE and the
    // contract already started — so that one keeps its own count, and the
    // expiring count keeps its date window.
    const [byStatus, items, activeCount, expiringCount] = await Promise.all([
      prisma.contract.groupBy({
        by: ["status"],
        where,
        _sum: { value: true },
        _count: { _all: true },
      }),
      prisma.contract.findMany({
        where,
        select: CONTRACT_LIST_SELECT,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.contract.count({ where: activeWhere }),
      prisma.contract.count({
        where: { AND: [where, expiringContractWhere(now)] },
      }),
    ]);

    const total = byStatus.reduce((sum, row) => sum + (row._count?._all ?? 0), 0);
    const totalValue = byStatus.reduce((sum, row) => sum + (row._sum?.value ?? 0), 0);
    const activeValue = byStatus.find((row) => row.status === "ACTIVE")?._sum?.value ?? 0;

    return NextResponse.json({
      items,
      total,
      page,
      pageSize,
      stats: {
        total,
        active: activeCount,
        expiringSoon: expiringCount,
        activeValue,
        totalValue,
      },
    });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("contracts", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    const {
      machineIds,
      companyId,
      contractType,
      billingCycle,
      customerId,
      startDate,
      endDate,
      value,
      amountPaid,
      paymentMethod,
      treasuryId,
      visitLimit,
      costPerCopy,
      earlyTerminationFee,
      notes,
    } = body;

    // A field this route does not read used to be dropped in silence: a caller
    // sending machineId believed the machine was linked and it never was.
    const unknownField = rejectUnknownFields(body, [
      "machineIds",
      "companyId",
      "contractType",
      "billingCycle",
      "customerId",
      "startDate",
      "endDate",
      "value",
      "amountPaid",
      "paymentMethod",
      "treasuryId",
      "visitLimit",
      "costPerCopy",
      "earlyTerminationFee",
      "notes",
    ]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }

    const VALID_CONTRACT_TYPES = ["ARCHIVE", "RENTAL", "VISIT", "WARRANTY", "CONTRACT_REQUIRED", "MAINTENANCE_ONLY", "MAINTENANCE_AND_PARTS", "MAINTENANCE_AND_PRINTING"];
    const VALID_BILLING_CYCLES = ["MONTHLY", "HALF_YEARLY", "QUARTERLY", "YEARLY"];
    const VALID_PAYMENT_METHODS = ["CASH", "CREDIT"];

    if (!customerId || typeof companyId !== "string" || !companyId) {
      return NextResponse.json({ error: "العميل والشركة مطلوبان", code: "CONTRACT_FIELDS_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "غير مسموح بإنشاء عقد لشركة أخرى", code: "COMPANY_SCOPE_FORBIDDEN" }, { status: 403 });
    }
    if (!VALID_CONTRACT_TYPES.includes(contractType)) {
      return NextResponse.json({ error: "نوع العقد غير صالح", code: "INVALID_CONTRACT_TYPE" }, { status: 400 });
    }
    if (!VALID_BILLING_CYCLES.includes(billingCycle)) {
      return NextResponse.json({ error: "دورة الفوترة غير صالحة", code: "INVALID_BILLING_CYCLE" }, { status: 400 });
    }
    if (!startDate || !endDate) {
      return NextResponse.json({ error: "تاريخ البداية والنهاية مطلوبان", code: "CONTRACT_FIELDS_REQUIRED" }, { status: 400 });
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return NextResponse.json({ error: "تاريخ غير صالح", code: "INVALID_DATE" }, { status: 400 });
    }
    if (end <= start) {
      return NextResponse.json({ error: "تاريخ النهاية يجب أن يكون بعد تاريخ البداية", code: "END_BEFORE_START" }, { status: 400 });
    }

    const normalizedValue = Number(value ?? 0);
    const normalizedPaid = Number(amountPaid ?? 0);
    const normalizedPaymentMethod = paymentMethod && VALID_PAYMENT_METHODS.includes(paymentMethod) ? paymentMethod : "CASH";

    if (!Number.isFinite(normalizedValue) || normalizedValue < 0) {
      return NextResponse.json({ error: "قيمة العقد غير صالحة", code: "INVALID_CONTRACT_VALUE" }, { status: 400 });
    }
    if (!Number.isFinite(normalizedPaid) || normalizedPaid < 0) {
      return NextResponse.json({ error: "المبلغ المدفوع غير صالح", code: "INVALID_AMOUNT_PAID" }, { status: 400 });
    }
    if (normalizedPaid > normalizedValue) {
      return NextResponse.json({ error: "المبلغ المدفوع لا يمكن أن يزيد عن قيمة العقد", code: "PAID_AMOUNT_EXCEEDS_VALUE" }, { status: 400 });
    }

    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
    }
    if (Array.isArray(machineIds) && machineIds.length > 0) {
      const distinctMachines = new Set(machineIds as string[]);
      const machines = await prisma.machine.findMany({
        where: { id: { in: [...distinctMachines] } },
        select: { id: true, serialNumber: true, companyId: true },
      });
      if (machines.length !== distinctMachines.size) {
        return NextResponse.json({ error: "جهاز غير موجود في سجل الأجهزة", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
      // A machine already owned by another company cannot be put under this
      // company's contract: the two companies' records would disagree about
      // where the machine is, and nothing on either screen would say so.
      const foreign = machines.filter((m) => m.companyId && m.companyId !== companyId);
      if (foreign.length > 0) {
        const numbers = foreign.map((m) => m.serialNumber).join("، ");
        return NextResponse.json(
          {
            error: `الأجهزة (${numbers}) مسجلة على شركة أخرى، فمينفعش تتربط بعقد هذه الشركة. انقل الجهاز للشركة أولاً أو اختر جهاز من أجهزة الشركة.`,
            code: "MACHINE_COMPANY_MISMATCH",
            serialNumbers: foreign.map((m) => m.serialNumber),
          },
          { status: 400 },
        );
      }
      // A machine with no company yet joins the contract's company, so it stops
      // being an unowned machine the moment it is put under a contract.
      const unowned = machines.filter((m) => !m.companyId).map((m) => m.id);
      if (unowned.length > 0) {
        await prisma.machine.updateMany({ where: { id: { in: unowned } }, data: { companyId } });
      }
    }

    try {
      const contract = await auditTransaction(async (tx) => {
      const contractNumber = await nextContractNumber(tx as never);
      const created = await tx.contract.create({
        data: {
          contractType,
          billingCycle,
          customerId,
          companyId,
          startDate: start,
          endDate: end,
          value: normalizedValue,
          amountPaid: 0,
          paymentMethod: normalizedPaymentMethod,
          visitLimit: visitLimit != null ? Number(visitLimit) : undefined,
          costPerCopy: costPerCopy != null ? Number(costPerCopy) : undefined,
          earlyTerminationFee: earlyTerminationFee != null ? Number(earlyTerminationFee) : undefined,
          notes: notes ?? undefined,
          contractNumber,
          ...(machineIds && {
            machines: {
              create: machineIds.map((machineId: string) => ({
                machineId,
              })),
            },
          }),
        },
      include: {
        customer: true,
        machines: {
          include: { machine: true },
        },
      },
      });

      if (normalizedPaid > 0) {
          const requestedTreasuryId =
            typeof treasuryId === "string" && treasuryId.trim() ? treasuryId.trim() : undefined;
          await postTreasuryTransaction(tx, {
            companyId,
            treasuryId: requestedTreasuryId,
            direction: "IN",
            voucherType: "RECEIPT",
            amount: normalizedPaid,
            transactionDate: new Date(),
            description: `تحصيل عقد ${contractNumber}`,
            partyType: created.contractType === "RENTAL" ? "RENTAL" : "MAINTENANCE_CONTRACT",
            contractId: created.id,
            // The customer is carried on the collection so it can be shown on
            // their statement; the party type stays the contract's own.
            customerId: created.customerId,
            createdBy: actor.id,
          });
      }
      return created;
      });
      return NextResponse.json(contract, { status: 201 });
    } catch (e: unknown) {
      if (e && typeof e === "object" && "code" in e && e.code === "P2002") {
        return NextResponse.json({ error: "رقم العقد مكرر، يرجى المحاولة مرة أخرى", code: "DUPLICATE_CONTRACT_NUMBER" }, { status: 409 });
      }
      throw e;
    }
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذر إنشاء العقد. لم يتم حفظ أي تغييرات.", code: "CONTRACT_CREATE_FAILED" }, { status: traceError("[contracts:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
