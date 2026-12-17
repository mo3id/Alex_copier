import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import {
  deleteMachineReplacement,
  ReplacementDeleteError,
} from "@/lib/machine-replacement";
import {
  guardedDeleteBlocked,
  readDeleteReason,
  requireDeleteReason,
  runGuardedDelete,
  writeDeleteAudit,
} from "@/lib/guarded-delete";

/**
 * Cancel one machine replacement. Guarded delete in the shape the rest of the
 * system uses: a written reason, an audit row, and every effect of the swap put
 * back — the trade-in product and its stock, the contract link, the new
 * machine's ownership and the old machine's return.
 */
async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("tradeIns", "delete");
  if (!actor) {
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reasonCheck = requireDeleteReason(readDeleteReason(request, body));
    if (!reasonCheck.ok) return reasonCheck.response;
    const reason = reasonCheck.reason;

    const result = await runGuardedDelete(prisma, async (tx) => {
      const undone = await deleteMachineReplacement(tx, { replacementId: id, reason });
      await writeDeleteAudit(tx, {
        userId: actor.id,
        action: "DELETE_MACHINE_REPLACEMENT",
        entityType: "MachineReplacement",
        entityId: id,
        reason,
        details: `الماكينة ${undone.oldSerial}${undone.contractNumber ? ` — عقد ${undone.contractNumber}` : ""}`,
      });
      return undone;
    });

    return NextResponse.json({ ok: true, deleted: true, result });
  } catch (error) {
    if (error instanceof ReplacementDeleteError) {
      return guardedDeleteBlocked(error.message, error.code, error.status);
    }
    traceError("DELETE /api/machine-replacements/[id]", error);
    return NextResponse.json(
      { error: "تعذر إلغاء الاستبدال", code: "REPLACEMENT_DELETE_FAILED" },
      { status: 500 },
    );
  }
}

export const DELETE = withApiErrors(DELETE__raw);
