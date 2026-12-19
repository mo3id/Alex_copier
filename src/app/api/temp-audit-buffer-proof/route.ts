import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";

// TEMPORARY. Proves the generic hook's row is now written inside the caller's
// transaction: it creates a customer (no explicit audit call) and throws, so the
// transaction rolls back. If the log is atomic, no row survives. Also creates one
// committed customer so a successful transaction is shown to log exactly one row.
async function POST__raw() {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  let rolledBack = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.customer.create({ data: { name: "QA-BUFFER-ROLLBACK عميل", companyId: "company3" } });
      throw new Error("rollback on purpose");
    });
  } catch {
    rolledBack = true;
  }

  const kept = await prisma.$transaction(async (tx) => {
    return tx.customer.create({ data: { name: "QA-BUFFER-COMMIT عميل", companyId: "company3" } });
  });

  return NextResponse.json({ ok: true, rolledBack, keptId: kept.id });
}

export const POST = withApiErrors(POST__raw);
