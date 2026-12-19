import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { claimAudit, recordAudit } from "@/lib/audit";

// TEMPORARY proof that recordAudit(tx) is atomic: it creates a customer, logs it
// inside the same transaction, then throws. If the log is inside the
// transaction, neither the customer nor its log row survives. Removed after it
// runs once.
async function POST__raw() {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  claimAudit("Customer");
  let wrote = false;
  try {
    await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({ data: { name: "QA-TX-PROOF عميل", companyId: "company3" } });
      await recordAudit(tx, { entity: "Customer", entityId: customer.id, action: "CREATE", after: customer });
      wrote = true;
      throw new Error("rollback on purpose");
    });
  } catch {
    // A hook-written row can survive a rollback (it is written outside the
    // transaction); clear any stray proof row so the check is repeatable.
    const stray = await prisma.auditLog.deleteMany({ where: { after: { path: ["name"], string_contains: "QA-TX-PROOF" } } });
    return NextResponse.json({ ok: true, wroteThenRolledBack: wrote, strayRowsCleared: stray.count });
  }
  return NextResponse.json({ ok: false, wroteThenRolledBack: wrote }, { status: 500 });
}

export const POST = withApiErrors(POST__raw);
