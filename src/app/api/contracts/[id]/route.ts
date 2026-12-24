import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { postTreasuryTransaction, reverseTreasuryTransaction, TreasuryError } from "@/lib/treasury";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { canViewCompanyReport } from "@/lib/company-scope";

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("contracts");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const contract = await prisma.contract.findUnique({
      where: { id },
      include: {
        customer: true,
        machines: {
          include: { machine: true },
        },
        visits: true,
      },
    });

    if (!contract) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(user as CompanyScopedActor, contract.companyId)) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json(contract);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("contracts", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const before = await prisma.contract.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!before) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (before.companyId && !canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذا العقد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const body = await request.json();
    const {
      machineIds,
      companyId,
      contractType,
      status,
      billingCycle,
      startDate,
      endDate,
      value,
      amountPaid,
      paymentMethod,
      visitLimit,
      costPerCopy,
      earlyTerminationFee,
      notes,
    } = body;

    const unknownField = rejectUnknownFields(body, [
      "machineIds",
      "companyId",
      "customerId",
      "treasuryId",
      "contractType",
      "status",
      "billingCycle",
      "startDate",
      "endDate",
      "value",
      "amountPaid",
      "paymentMethod",
      "visitLimit",
      "costPerCopy",
      "earlyTerminationFee",
      "notes",
    ]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }

    const VALID_CONTRACT_TYPES = ["ARCHIVE", "RENTAL", "VISIT", "WARRANTY", "CONTRACT_REQUIRED", "MAINTENANCE_ONLY", "MAINTENANCE_AND_PARTS", "MAINTENANCE_AND_PRINTING"];
    const VALID_CONTRACT_STATUSES = ["ACTIVE", "EXPIRED", "TERMINATED", "SUSPENDED"];
    const VALID_BILLING_CYCLES = ["MONTHLY", "HALF_YEARLY", "QUARTERLY", "YEARLY"];
    const VALID_PAYMENT_METHODS = ["CASH", "CREDIT"];

    if (contractType !== undefined && !VALID_CONTRACT_TYPES.includes(contractType)) {
      return NextResponse.json({ error: "نوع العقد غير صالح", code: "INVALID_CONTRACT_TYPE" }, { status: 400 });
    }
    if (status !== undefined && !VALID_CONTRACT_STATUSES.includes(status)) {
      return NextResponse.json({ error: "حالة العقد غير صالحة", code: "INVALID_CONTRACT_STATUS" }, { status: 400 });
    }
    if (billingCycle !== undefined && !VALID_BILLING_CYCLES.includes(billingCycle)) {
      return NextResponse.json({ error: "دورة الفوترة غير صالحة", code: "INVALID_BILLING_CYCLE" }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {};
    if (contractType !== undefined) updateData.contractType = contractType;
    if (status !== undefined) updateData.status = status;
    if (billingCycle !== undefined) updateData.billingCycle = billingCycle;
    if (companyId !== undefined) updateData.companyId = companyId || null;
    if (startDate !== undefined) updateData.startDate = new Date(startDate);
    if (endDate !== undefined) updateData.endDate = new Date(endDate);
    if (value !== undefined) updateData.value = Number(value);
    if (value !== undefined && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "INVALID_CONTRACT_VALUE" }, { status: 400 });
    }
    // Cash collections are represented by linked treasury vouchers. Never
    // overwrite their aggregate from a form value during contract edits.
    if (paymentMethod !== undefined) updateData.paymentMethod = VALID_PAYMENT_METHODS.includes(paymentMethod) ? paymentMethod : undefined;
    if (visitLimit !== undefined) updateData.visitLimit = visitLimit != null ? Number(visitLimit) : null;
    if (costPerCopy !== undefined) updateData.costPerCopy = costPerCopy != null ? Number(costPerCopy) : null;
    if (earlyTerminationFee !== undefined) updateData.earlyTerminationFee = earlyTerminationFee != null ? Number(earlyTerminationFee) : null;
    if (notes !== undefined) updateData.notes = notes;

    if (Array.isArray(machineIds) && machineIds.length > 0) {
      const distinctMachines = new Set(machineIds as string[]);
      const foundMachines = await prisma.machine.count({ where: { id: { in: [...distinctMachines] } } });
      if (foundMachines !== distinctMachines.size) {
        return NextResponse.json({ error: "جهاز غير موجود في سجل الأجهزة", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
    }

    const contract = await auditTransaction(async (tx) => {
      const original = await tx.contract.findUnique({ where: { id }, select: { id: true, companyId: true, contractType: true, contractNumber: true, amountPaid: true, value: true, status: true } });
      if (!original) throw Object.assign(new Error("العقد غير موجود"), { code: "P2025" });
      const requestedPaid = amountPaid === undefined ? Number(original.amountPaid) : Number(amountPaid);
      if (!Number.isFinite(requestedPaid) || requestedPaid < 0 || requestedPaid > Number(value ?? original.value)) {
        throw Object.assign(new Error("المبلغ المدفوع غير صالح"), { code: "INVALID_CONTRACT_PAID_AMOUNT" });
      }
      if (requestedPaid < Number(original.amountPaid)) {
        throw Object.assign(new Error("تحصيلات العقد لا تُقلَّل بدون إذن استرداد"), { code: "CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED" });
      }
      if (requestedPaid > Number(original.amountPaid)) {
        if (status === "TERMINATED") {
          throw Object.assign(new Error("أنهِ العقد قبل تسجيل تحصيلات إضافية"), { code: "COLLECTION_ON_TERMINATION" });
        }
        const targetCompanyId = companyId !== undefined ? companyId : original.companyId;
        if (!targetCompanyId) throw Object.assign(new Error("الشركة مطلوبة لتحصيل العقد"), { code: "COMPANY_REQUIRED" });
        if (original.companyId && targetCompanyId !== original.companyId) {
          throw Object.assign(new Error("الشركة لا تتغير بعد تحصيل على العقد"), { code: "COMPANY_LOCKED_BY_COLLECTION" });
        }
        await postTreasuryTransaction(tx, {
          companyId: targetCompanyId,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: Number((requestedPaid - Number(original.amountPaid)).toFixed(2)),
          description: `تحصيل عقد ${original.contractNumber}`,
          partyType: original.contractType === "RENTAL" ? "RENTAL" : "MAINTENANCE_CONTRACT",
          contractId: original.id,
          createdBy: actor.id,
        });
      }
      if (status === "TERMINATED" && original.status === "ACTIVE") {
        const receipts = await tx.treasuryTransaction.findMany({
          where: { contractId: id, partyType: { in: ["MAINTENANCE_CONTRACT", "RENTAL"] }, voucherType: "RECEIPT", status: "POSTED", isDeleted: false, reversedTransactionId: null },
          select: { id: true },
        });
        for (const receipt of receipts) await reverseTreasuryTransaction(tx, receipt.id, actor.id, `إلغاء العقد ${original.contractNumber}`);
        updateData.amountPaid = 0;
      }
      if (machineIds) {
        await tx.contractMachine.deleteMany({ where: { contractId: id } });
      }

      return tx.contract.update({
        where: { id },
        data: {
          ...updateData,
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
          company: true,
          machines: {
            include: { machine: true },
          },
          visits: true,
        },
      });
    });

    return NextResponse.json(contract);
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error) {
      const code = (error as Error & { code: string }).code;
      if (["INVALID_CONTRACT_PAID_AMOUNT", "CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED", "COLLECTION_ON_TERMINATION", "COMPANY_REQUIRED", "COMPANY_LOCKED_BY_COLLECTION"].includes(code)) {
        return NextResponse.json({ error: error.message, code }, { status: 400 });
      }
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[contracts:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("contracts", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const before = await prisma.contract.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!before) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (before.companyId && !canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذا العقد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    await auditTransaction(async (tx) => {
      const original = await tx.contract.findUnique({ where: { id }, select: { contractNumber: true } });
      if (!original) throw Object.assign(new Error("العقد غير موجود"), { code: "P2025" });
      const receipts = await tx.treasuryTransaction.findMany({
        where: { contractId: id, partyType: { in: ["MAINTENANCE_CONTRACT", "RENTAL"] }, voucherType: "RECEIPT", status: "POSTED", isDeleted: false, reversedTransactionId: null },
        select: { id: true },
      });
      for (const receipt of receipts) await reverseTreasuryTransaction(tx, receipt.id, actor.id, `حذف العقد ${original.contractNumber}`);
      // The receipt and its reversal stay in the treasury as history. Detach
      // them (and other soft links) explicitly so the delete never depends on
      // how the foreign key was created in an older migration.
      await tx.treasuryTransaction.updateMany({ where: { contractId: id }, data: { contractId: null } });
      await tx.visit.updateMany({ where: { contractId: id }, data: { contractId: null } });
      await tx.contract.delete({ where: { id } });
    });
    return NextResponse.json({ message: "تم حذف العقد" });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[contracts:DELETE] failed", error);
    return NextResponse.json({ error: "تعذر حذف العقد. العقد ما زال موجوداً — أعد المحاولة.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
