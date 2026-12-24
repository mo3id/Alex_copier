import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";

export const dynamic = "force-dynamic";

async function PATCH__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("chartOfAccounts");
  if (!user) return authFailure(await requireAuth());
  const actor = await requireAction("chartOfAccounts", "edit");
  if (!actor) {
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const existing = await prisma.account.findUnique({ where: { id }, select: { id: true, name: true, companyId: true } });
  if (!existing) {
    return NextResponse.json({ error: "الحساب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
  }
  // A chart of accounts belongs to one company: a reader tied to another one
  // does not rename or retire it by sending its id.
  if (!canViewCompanyReport(actor as CompanyScopedActor, existing.companyId)) {
    return NextResponse.json({ error: "الحساب مش تابع لشركتك", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const data: { name?: string; isActive?: boolean } = {};
  if (typeof body?.name === "string") {
    const name = body.name.trim();
    if (!name) {
      return NextResponse.json({ error: "اسم الحساب مطلوب.", code: "VALIDATION_FAILED" }, { status: 400 });
    }
    data.name = name;
  }
  if (typeof body?.isActive === "boolean") data.isActive = body.isActive;
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "مفيش تغيير مطلوب.", code: "VALIDATION_FAILED" }, { status: 400 });
  }

  const account = await prisma.account.update({ where: { id }, data, select: { id: true, code: true, name: true, isActive: true } });
  return NextResponse.json({ account });
}

export const PATCH = withApiErrors(PATCH__raw);

async function DELETE__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageAccess("chartOfAccounts");
  if (!user) return authFailure(await requireAuth());
  const actor = await requireAction("chartOfAccounts", "delete");
  if (!actor) {
    return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
  }

  const { id } = await params;
  const existing = await prisma.account.findUnique({
    where: { id },
    select: { id: true, code: true, name: true, companyId: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "الحساب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
  }
  if (!canViewCompanyReport(actor as CompanyScopedActor, existing.companyId)) {
    return NextResponse.json({ error: "الحساب مش تابع لشركتك", code: "CROSS_COMPANY" }, { status: 403 });
  }

  // A delete here used to be impossible from the screen. It stays impossible
  // while the account carries anything, because deleting it would take its
  // journal lines with it and change the trial balance without a trace. The
  // refusal names the count and the way through: deactivate the account, or
  // reverse the entries that use it.
  const [journalItems, roleMaps] = await Promise.all([
    prisma.journalEntryItem.count({ where: { accountId: id } }),
    prisma.accountingRoleMap.count({ where: { accountId: id } }),
  ]);
  const blockers: { key: string; label: string; count: number }[] = [
    { key: "journalItems", label: "سطور قيود", count: journalItems },
    { key: "roleMaps", label: "أدوار محاسبية مربوطة", count: roleMaps },
  ].filter((b) => b.count > 0);
  if (blockers.length > 0) {
    const details = blockers.map((b) => `${b.label} ${b.count}`).join("، ");
    return NextResponse.json(
      {
        error: `لا يمكن حذف الحساب ${existing.code} — ${existing.name} لأن عليه ${details}. لو مش بتستخدمه، عطّله من التعديل (بيختفي من القوائم وقيوده تفضل في مكانها). لو عايز تحذفه فعلًا، لازم تعكس أو تحذف القيود اللي بتستخدمه الأول.`,
        code: "ACCOUNT_HAS_ENTRIES",
        blockers,
      },
      { status: 409 },
    );
  }

  await prisma.account.delete({ where: { id } });
  return NextResponse.json({ deleted: true, message: `تم حذف الحساب ${existing.code} — ${existing.name}` });
}

export const DELETE = withApiErrors(DELETE__raw);

