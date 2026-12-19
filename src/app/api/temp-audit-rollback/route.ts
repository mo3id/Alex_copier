import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";

// TEMPORARY proof that the audit row is written inside the caller's transaction:
// this creates a customer and then throws, so the transaction rolls back. If the
// log is atomic, no row survives. Removed from the repo right after it runs.
export async function POST() {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  let created = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.customer.create({ data: { name: "QA-ROLLBACK-PROOF عميل", companyId: "company3" } });
      created = true;
      throw new Error("rollback on purpose");
    });
  } catch {
    return NextResponse.json({ ok: true, createdThenRolledBack: created });
  }
  return NextResponse.json({ ok: false, createdThenRolledBack: created }, { status: 500 });
}
