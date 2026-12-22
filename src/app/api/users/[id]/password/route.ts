import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireSuperAdmin } from "@/lib/auth-helpers";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { openCredential } from "@/lib/credentials";

export const dynamic = "force-dynamic";

/**
 * Reveal one account's stored password, on demand, for the roles that manage
 * user accounts (general manager, company manager, accountant — inside their
 * own company).
 *
 * The users list no longer carries a password: it carries `hasPassword`, and
 * this endpoint answers for a single account at a time. The response is marked
 * no-store so it cannot be kept by a shared cache or restored from a
 * back/forward page after the reader has moved on.
 */
async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireSuperAdmin();
    if (!admin) {
      const authed = await requireAuth();
      if (!authed) return authFailure(authed);
      return NextResponse.json(
        {
          error: "كشف كلمة المرور متاح للمدير العام ومدير الشركة والمحاسبين فقط.",
          code: "FORBIDDEN",
        },
        { status: 403 },
      );
    }

    const { id } = await params;
    const scopeCompanyId = companyScopeFilter(admin as CompanyScopedActor);
    const target = await prisma.user.findFirst({
      where: { id, ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}) },
      select: { id: true, displayPassword: true },
    });
    if (!target) {
      return NextResponse.json(
        { error: "المستخدم غير موجود — حدّث الصفحة.", code: "USER_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (!target.displayPassword) {
      return NextResponse.json(
        {
          error: "لا توجد كلمة مرور محفوظة لهذا الحساب. غيّرها من شاشة المستخدمين ليصبح لها كلمة مرور معروفة.",
          code: "PASSWORD_UNAVAILABLE",
        },
        { status: 409 },
      );
    }

    // Reading a password back is an action, not a page view: the log has to say
    // who read whose password and when. The value itself is never logged.
    try {
      await prisma.auditLog.create({
        data: {
          entity: "User",
          entityId: target.id,
          action: "PASSWORD_REVEAL",
          screen: "/users",
          actorId: admin.id,
          actorName: typeof admin.name === "string" ? admin.name : null,
          actorRole: typeof admin.role === "string" ? admin.role : null,
          companyId: (admin.companyId as string | null | undefined) ?? null,
          after: { revealedUserId: target.id },
        },
      });
    } catch {
      // The reveal itself already passed the permission check; a failed log
      // write must not turn it into an error page.
    }

    return NextResponse.json(
      { id: target.id, password: openCredential(target.displayPassword) },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
          Pragma: "no-cache",
        },
      },
    );
  } catch (error) {
    console.error("GET /api/users/[id]/password failed", error);
    return NextResponse.json(
      { error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" },
      { status: 500 },
    );
  }
}

export const GET = withApiErrors(GET__raw);
