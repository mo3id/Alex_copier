import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { nextContractNumber } from "@/lib/contract-number";
import { traceError } from "@/lib/prisma-errors";
import { postTreasuryTransaction, TreasuryError } from "@/lib/treasury";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw() {
  try {
    const user = await requirePageAccess("contracts");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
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
  } catch {
    return NextResponse.json({ error: "Failed to fetch contracts" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("contracts", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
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

    const VALID_CONTRACT_TYPES = ["ARCHIVE", "RENTAL", "MAINTENANCE", "VISIT", "WARRANTY", "CONTRACT_REQUIRED", "MAINTENANCE_ONLY", "MAINTENANCE_AND_PARTS", "MAINTENANCE_AND_PRINTING", "PENDING"];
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
      const foundMachines = await prisma.machine.count({ where: { id: { in: [...distinctMachines] } } });
      if (foundMachines !== distinctMachines.size) {
        return NextResponse.json({ error: "جهاز غير موجود في سجل الأجهزة", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
    }

    try {
      const contract = await prisma.$transaction(async (tx) => {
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
