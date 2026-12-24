import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { auditTransaction, recordAudit } from "@/lib/audit";
import { machineDeletionBlockers, describeMachineBlockers, isMachineDeletable } from "@/lib/machine-replacement";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

/**
 * Archive a machine in one action.
 *
 * A machine that has traded — an ownership history, a contract, a reading —
 * cannot be deleted: the trail is the reason it exists. Until now the delete
 * button answered "no" and the API's suggestion ("archive") was never shown on
 * any screen, so the machine was simply stuck. This is the other half of that
 * button: one call, one transaction, the machine retired with its owner link
 * cleared and its history kept, and the counts it touched returned so the
 * confirmation can say what happened.
 */
async function POST__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAction("machines", "delete");
    if (!actor) {
      return NextResponse.json(
        { error: "لا تملك صلاحية أرشفة الماكينة. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }
    const { id } = await params;

    const machine = await prisma.machine.findUnique({
      where: { id },
      select: { id: true, serialNumber: true, currentStatus: true, currentOwnerId: true, companyId: true },
    });
    if (!machine) {
      return NextResponse.json({ error: "الماكينة غير موجودة", code: "MACHINE_NOT_FOUND" }, { status: 404 });
    }
    const foreignMachine = crossCompanyResponse(actor as CompanyScopedActor, machine.companyId);
    if (foreignMachine) return foreignMachine;
    if (machine.currentStatus === "SCRAPPED") {
      return NextResponse.json(
        { error: `الماكينة ${machine.serialNumber} مؤرشفة بالفعل`, code: "ALREADY_ARCHIVED" },
        { status: 409 },
      );
    }

    const blockers = await machineDeletionBlockers(id);
    const historyCount = await prisma.machineOwnerHistory.count({ where: { machineId: id } });
    const readingCount = await prisma.meterReading.count({ where: { machineId: id } });

    const archived = await auditTransaction(async (tx) => {
      const updated = await tx.machine.update({
        where: { id },
        data: {
          currentStatus: "SCRAPPED",
          // The machine is out of the customer's hands. The ownership history
          // keeps who had it and when — clearing this link loses nothing.
          currentOwnerId: null,
        },
        select: { id: true, serialNumber: true, currentStatus: true, companyId: true },
      });
      await recordAudit(tx, {
        entity: "Machine",
        entityId: id,
        action: "UPDATE",
        companyId: machine.companyId ?? undefined,
        before: { currentStatus: machine.currentStatus, currentOwnerId: machine.currentOwnerId },
        after: { currentStatus: updated.currentStatus, currentOwnerId: null },
      });
      return updated;
    });

    return NextResponse.json({
      archived: true,
      machine: archived,
      kept: { ownershipHistory: historyCount, meterReadings: readingCount },
      deletable: isMachineDeletable(blockers),
      blockers: describeMachineBlockers(blockers),
      message: `تمت أرشفة الماكينة ${machine.serialNumber}: حالتها بقت «مكهننة» واتفك ارتباطها بالعميل، وتاريخ ملكيتها (${historyCount} سجل) وعداداتها (${readingCount} قراءة) فضلوا محفوظين.`,
    });
  } catch (error) {
    return NextResponse.json(
      { error: "تعذرت أرشفة الماكينة. لم يتم حفظ أي تغييرات.", code: "ARCHIVE_FAILED" },
      { status: traceError("[machines:archive]", error) },
    );
  }
}

export const POST = withApiErrors(POST__raw);
