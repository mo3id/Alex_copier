import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireSuperAdmin, requirePageAccess } from "@/lib/auth-helpers";
import { companyScopeFilter, isGroupLevelRole, type CompanyScopedActor } from "@/lib/company-scope";
import { ROLES, isGroupLevelAdminRole } from "@/lib/permissions";
import { sealCredential } from "@/lib/credentials";
import { checkEgyptPhone, PHONE_ERROR_AR } from "@/lib/phone";

async function GET__raw(request?: Request) {
  try {
    const admin = await requireSuperAdmin();
    // The matrix owns this screen now: a role that is not granted «المستخدمون»
    // is refused even if it carries an admin role key.
    if (!admin || !(await requirePageAccess("users"))) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const scopeCompanyId = companyScopeFilter(admin as CompanyScopedActor);
    // The list never carries a password. It carries `hasPassword`, and the
    // password itself is read one account at a time from
    // GET /api/users/[id]/password by a role that may manage users.
    // The screen's search and role filter belong in the query: the list used to
    // arrive whole and get filtered in the browser.
    const params = request ? new URL(request.url).searchParams : new URLSearchParams();
    const q = (params.get("q") ?? "").trim();
    const role = (params.get("role") ?? "").trim();
    const where = {
      ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
      ...(role ? { role: role as never } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" as const } },
              { phone: { contains: q } },
            ],
          }
        : {}),
    };
    // 0 = living users, 1 = archived, all = both.
    const archivedParam = (params.get("archived") ?? "").trim();
    if (archivedParam === "1") (where as Record<string, unknown>).isActive = false;
    else if (archivedParam === "0") (where as Record<string, unknown>).isActive = true;
    const users = await prisma.user.findMany({
      // No filter and no company scope means "every user", which the query
      // expresses as an absent where clause, not an empty one.
      where: Object.keys(where).length ? where : undefined,
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        roleId: true,
        roleRef: { select: { id: true, key: true, name: true } },
        companyId: true,
        isActive: true,
        createdAt: true,
        displayPassword: true,
        passwordHash: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(
      users.map(({ displayPassword, passwordHash, ...user }) => ({
        ...user,
        // Every account signs in with a password, so this is true unless the
        // hash is empty; it says nothing about whether the password can be
        // read back. The eye is driven by `canRevealPassword`.
        hasPassword: Boolean(passwordHash),
        canRevealPassword: Boolean(displayPassword),
      })),
    );
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const admin = await requireSuperAdmin();
    // The matrix owns this screen now: a role that is not granted «المستخدمون»
    // is refused even if it carries an admin role key.
    if (!admin || !(await requirePageAccess("users"))) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    // A field this route does not read used to be dropped in silence, so a
    // caller could believe it set a role or a company it never set.
    const unknownField = rejectUnknownFields(body, ["name", "phone", "password", "role", "roleId", "companyId"]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phoneCheck = checkEgyptPhone(body.phone);
    const phone = phoneCheck.ok ? phoneCheck.value : "";
    const password = typeof body.password === "string" ? body.password : "";
    const role = body.role;
    const roleIdInput = typeof body.roleId === "string" && body.roleId.trim() ? body.roleId.trim() : null;
    const companyId =
      typeof body.companyId === "string" && body.companyId !== "" ? body.companyId : null;

    if (!name || !phone || !password) {
      return NextResponse.json(
        { error: "الاسم ورقم التليفون وكلمة المرور والدور مطلوبة", code: "USER_FIELDS_REQUIRED" },
        { status: 400 }
      );
    }
    if (!phoneCheck.ok) {
      return NextResponse.json({ error: PHONE_ERROR_AR, code: "INVALID_PHONE", fieldErrors: { phone: PHONE_ERROR_AR } }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: "كلمة المرور يجب أن تكون 6 أحرف على الأقل", code: "PASSWORD_TOO_SHORT" },
        { status: 400 }
      );
    }
    // A role invented on the roles screen is a real Role row, not an enum
    // value. It is assigned through roleId, and the enum column keeps a base
    // for the places that still compare it; roleId wins when permissions are
    // resolved, so the custom set is what the user actually gets.
    let customRole: { id: string; key: string; name: string } | null = null;
    if (roleIdInput) {
      customRole = await prisma.role.findUnique({
        where: { id: roleIdInput },
        select: { id: true, key: true, name: true },
      });
      if (!customRole) {
        return NextResponse.json({ error: "الدور المختار غير موجود", code: "ROLE_NOT_FOUND" }, { status: 400 });
      }
    }
    if (!customRole && !ROLES.includes(role)) {
      return NextResponse.json({ error: "الدور غير صالح", code: "INVALID_ROLE" }, { status: 400 });
    }
    // A custom role is assigned by roleId, and the enum column keeps a base for
    // the places that still compare it. That base is EMPLOYEE — never a
    // built-in role the caller happened to name — and a role name the code does
    // not know is refused instead of being turned into EMPLOYEE in silence, so
    // nobody ends up with fewer permissions than they were promised.
    if (customRole && role !== undefined && !ROLES.includes(role)) {
      return NextResponse.json(
        {
          error: `الدور «${String(role)}» غير معروف. أرسل roleId لدور مخصص، أو اسم دور من أدوار النظام.`,
          code: "INVALID_ROLE",
        },
        { status: 400 },
      );
    }

    // The general manager and the accountant both run the whole book: either may
    // place a user inside any company and hand out any role. Every other role
    // manages its own company's accounts only and may not hand out a general
    // manager or company manager role. Before this, a company manager could
    // create a user inside another company and promote it to general manager.
    const actorIsGeneralManager = isGroupLevelAdminRole(admin.role);
    const assignedRoleKey = customRole ? customRole.key : (role as string);
    if (!actorIsGeneralManager) {
      if (companyId && admin.companyId && companyId !== admin.companyId) {
        return NextResponse.json(
          { error: "لا يمكن إنشاء مستخدم في شركة أخرى. حسابك مرتبط بشركتك فقط.", code: "COMPANY_SCOPE_FORBIDDEN" },
          { status: 403 },
        );
      }
      if (!admin.companyId && companyId) {
        return NextResponse.json(
          { error: "لا يمكن إنشاء مستخدم في شركة محددة من حساب غير مرتبط بشركة.", code: "COMPANY_SCOPE_FORBIDDEN" },
          { status: 403 },
        );
      }
      if (assignedRoleKey === "GENERAL_MANAGER" || assignedRoleKey === "COMPANY_MANAGER") {
        return NextResponse.json(
          { error: "تعيين مدير عام أو مدير شركة من صلاحية المدير العام وحده.", code: "ROLE_ASSIGN_FORBIDDEN" },
          { status: 403 },
        );
      }
    }

    // A role that works inside one company cannot work nowhere: without a
    // company the account is scoped to nothing and every company list it opens
    // is empty. Only the roles that span companies may be created without one.
    if (!isGroupLevelRole(assignedRoleKey) && !companyId) {
      return NextResponse.json(
        {
          error: `الدور «${customRole ? customRole.name : assignedRoleKey}» بيشتغل داخل شركة واحدة، فلازم تختار الشركة قبل الحفظ. الأدوار اللي بتشتغل على كل الشركات: مدير عام، محاسب.`,
          code: "COMPANY_REQUIRED_FOR_ROLE",
        },
        { status: 400 },
      );
    }

    const existing = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (existing) {
      return NextResponse.json({ error: "رقم التليفون مستخدم بالفعل", code: "DUPLICATE_PHONE" }, { status: 409 });
    }

    if (companyId) {
      const company = await prisma.company.findUnique({ where: { id: companyId } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
    }

    const resolvedRole = customRole
      ? ((ROLES.includes(role) ? role : "EMPLOYEE") as typeof role)
      : role;
    const matchedRoleRecord =
      customRole ??
      (await prisma.role
        ?.findUnique?.({ where: { key: resolvedRole }, select: { id: true } })
        ?.catch(() => null));

    const passwordHash = await hash(password, 10);
    // Business rule: a user with the ENGINEER role always owns an engineer
    // profile (assignments, visits, custody). Create both atomically.
    const user = await auditTransaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name,
          phone,
          passwordHash,
          // Kept so the users screen can reveal it to the roles that manage
          // accounts; it is never returned by a list endpoint. Sealed with
          // AES-256-GCM: the column used to hold the password in clear text.
          displayPassword: sealCredential(password),
          role: resolvedRole,
          roleId: matchedRoleRecord?.id ?? null,
          companyId: actorIsGeneralManager ? companyId : admin.companyId,
        },
        select: {
          id: true,
          name: true,
          phone: true,
          role: true,
          roleId: true,
          companyId: true,
          isActive: true,
          createdAt: true,
        },
      });
      if (role === "ENGINEER") {
        await tx.engineer.create({ data: { userId: created.id, name } });
      }
      return created;
    });

    return NextResponse.json(user, { status: 201 });
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return NextResponse.json({ error: "رقم التليفون مستخدم بالفعل", code: "DUPLICATE_PHONE" }, { status: 409 });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
