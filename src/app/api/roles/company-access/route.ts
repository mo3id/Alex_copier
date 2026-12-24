import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireSuperAdmin, requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { reportCompanyIds } from "@/lib/company-scope";

async function deny() {
  const authed = await requireAuth();
  return authFailure(authed);
}

/**
 * Per-user access to the financial report of each company.
 *
 * The permissions matrix is per role; this is the one axis that has to be per
 * user — two accountants can hold the same role and still need a different set
 * of companies. The rows written here are read by `reportCompanyIds` in
 * `@/lib/company-scope`, so a save takes effect on the next request (auth is
 * re-read from the database, not from the token).
 *
 * Sitting under /api/roles keeps it next to the screen that edits it and
 * outside the action matrix: it administers access rather than operating a
 * business page, exactly like the other /api/roles endpoints.
 */
async function GET__raw() {
  try {
    if (!(await requireSuperAdmin()) || !(await requirePageAccess("rolesPermissions"))) return deny();

    const [companies, users] = await Promise.all([
      prisma.company.findMany({
        select: { id: true, name: true, nameAr: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.user.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          phone: true,
          role: true,
          companyId: true,
          companyAccess: { select: { companyId: true } },
          company: { select: { name: true, nameAr: true } },
        },
        orderBy: [{ role: "asc" }, { name: "asc" }],
      }),
    ]);

    return NextResponse.json({
      companies,
      users: users.map((user) => {
        const explicitCompanyIds = user.companyAccess.map((row) => row.companyId);
        // null = every company (general manager, or a group-level user with no
        // home company and no explicit grant).
        const effectiveCompanyIds = reportCompanyIds({
          id: user.id,
          role: user.role,
          companyId: user.companyId,
          companyAccessIds: explicitCompanyIds,
        });
        return {
          id: user.id,
          name: user.name,
          phone: user.phone,
          role: user.role,
          companyId: user.companyId,
          companyName: user.company?.nameAr || user.company?.name || null,
          explicitCompanyIds,
          effectiveCompanyIds,
        };
      }),
    });
  } catch (error) {
    console.error("GET /api/roles/company-access failed", error);
    return NextResponse.json(
      { error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" },
      { status: 500 }
    );
  }
}

async function PUT__raw(request: Request) {
  try {
    if (!(await requireSuperAdmin()) || !(await requirePageAccess("rolesPermissions"))) return deny();

    const body = (await request.json().catch(() => null)) as {
      userId?: unknown;
      companyIds?: unknown;
    } | null;

    const userId = typeof body?.userId === "string" ? body.userId : "";
    const rawIds = body?.companyIds;
    if (!userId || !Array.isArray(rawIds)) {
      return NextResponse.json(
        { error: "البيانات المرسلة غير مكتملة. راجع الحقول.", code: "INPUT_INVALID" },
        { status: 400 }
      );
    }

    const companyIds = Array.from(
      new Set(
        rawIds.filter(
          (value): value is string => typeof value === "string" && value.length > 0
        )
      )
    );

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    if (!user) {
      return NextResponse.json({ error: "المستخدم غير موجود — حدّث الصفحة.", code: "USER_NOT_FOUND" }, { status: 404 });
    }
    // The general manager sees every company by definition; a row here would be
    // silently ignored, which is worse than refusing the save.
    if (user.role === "GENERAL_MANAGER") {
      return NextResponse.json(
        { error: "لا يمكن تعديل حساب المدير العام أو حذفه.", code: "GENERAL_MANAGER_PROTECTED" },
        { status: 403 }
      );
    }

    if (companyIds.length > 0) {
      const found = await prisma.company.count({ where: { id: { in: companyIds } } });
      if (found !== companyIds.length) {
        return NextResponse.json(
          { error: "الشركة غير معروفة — اختر شركة من القائمة.", code: "COMPANY_UNKNOWN" },
          { status: 400 }
        );
      }
    }

    // An empty list means "no explicit grant": the user falls back to their
    // home company (or to every company when they have none). This is also how
    // the screen's Reset button works.
    await auditTransaction(async (tx) => {
      await tx.userCompanyAccess.deleteMany({ where: { userId } });
      if (companyIds.length > 0) {
        await tx.userCompanyAccess.createMany({
          data: companyIds.map((companyId) => ({ userId, companyId })),
        });
      }
    });

    return NextResponse.json({ ok: true, userId, companyIds });
  } catch (error) {
    console.error("PUT /api/roles/company-access failed", error);
    return NextResponse.json(
      { error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" },
      { status: 500 }
    );
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
