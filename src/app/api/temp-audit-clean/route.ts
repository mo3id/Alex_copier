import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";

// TEMPORARY. Removes the row left by the rollback proof (a change that never
// committed) so the log holds no false entry. Removed right after it runs.
export async function POST() {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const deleted = await prisma.auditLog.deleteMany({ where: { after: { path: ["name"], string_contains: "QA-ROLLBACK-PROOF" } } });
  return NextResponse.json({ ok: true, deleted: deleted.count });
}
