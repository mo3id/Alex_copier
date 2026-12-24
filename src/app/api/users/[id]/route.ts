import { withApiErrors, authFailure, deleteFailureResponse } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit } from "@/lib/audit";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireSuperAdmin } from "@/lib/auth-helpers";
import { isGroupLevelRole } from "@/lib/company-scope";
import { ROLES, isGroupLevelAdminRole } from "@/lib/permissions";
import { isSealedCredential, sealCredential } from "@/lib/credentials";
import { checkEgyptPhone, PHONE_ERROR_AR } from "@/lib/phone";

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireSuperAdmin();
    if (!admin) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const target = await prisma.user.findUnique({
      where: { id },
      include: {
        engineer: true,
      },
    });

    if (!target) {
      return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });
    }

    if (target.id === admin.id) {
      return NextResponse.json({ error: "لا يمكنك حذف حسابك الشخصي" }, { status: 400 });
    }

    if (target.role === "GENERAL_MANAGER") {
      const otherActiveGm = await prisma.user.count({
        where: { role: "GENERAL_MANAGER", isActive: true, id: { not: target.id } },
      });
      if (otherActiveGm === 0) {
        return NextResponse.json(
          { error: "لا يمكن حذف آخر حساب مدير عام نشط في النظام", code: "LAST_GENERAL_MANAGER" },
          { status: 409 }
        );
      }
    }

    // A user is referenced by the money he created or handled, and by his
    // employee profile. Those rows are history: they cannot be re-pointed or
    // erased, so the delete has to say what holds the account instead of
    // failing with a bare «تعذر الحذف. السجل ما زال موجوداً».
    const [createdVouchers, postedVouchers, paidExpenses, collectedSettlements, verifiedSettlements, employeeProfile] =
      await Promise.all([
        // Only live vouchers hold the account: the schema clears the link on
        // the ones that were already deleted, so a dead row is never a reason.
        prisma.treasuryTransaction.count({ where: { createdBy: id, isDeleted: false } }),
        prisma.treasuryTransaction.count({ where: { postedBy: id, isDeleted: false } }),
        prisma.expense.count({ where: { paidBy: id } }),
        prisma.settlement.count({ where: { collectedBy: id } }),
        prisma.settlement.count({ where: { verifiedBy: id } }),
        prisma.employee.findFirst({ where: { userId: id }, select: { id: true, fullName: true } }),
      ]);

    const holds: string[] = [];
    if (createdVouchers > 0) holds.push(`${createdVouchers} سند خزينة أنشأها`);
    if (postedVouchers > 0) holds.push(`${postedVouchers} سند خزينة رحّلها`);
    if (paidExpenses > 0) holds.push(`${paidExpenses} مصروف مدفوع باسمه`);
    if (collectedSettlements > 0) holds.push(`${collectedSettlements} تسوية حصّلها`);
    if (verifiedSettlements > 0) holds.push(`${verifiedSettlements} تسوية اعتمدها`);
    if (employeeProfile) holds.push(`ملف موظف مرتبط (${employeeProfile.fullName})`);

    if (holds.length > 0) {
      return NextResponse.json(
        {
          error: `لا يمكن حذف المستخدم لأنه مرتبط بسجلات لا تُمسح: ${holds.join("، ")}. أوقف الحساب بدل حذفه من نفس الشاشة، فيتوقف عن الدخول ويبقى السجل سليماً.`,
          code: "USER_HAS_HISTORY",
          blockers: {
            createdVouchers,
            postedVouchers,
            paidExpenses,
            collectedSettlements,
            verifiedSettlements,
            employeeProfile: Boolean(employeeProfile),
          },
        },
        { status: 409 },
      );
    }

    if (target.role === "ENGINEER") {
      const engineerId = target.engineer?.id;
      if (engineerId) {
        const hasLinkedRecords = await auditTransaction(async (tx) => {
          const [assignments, visits, settlements, custody, salaries, warranties] = await Promise.all([
            tx.serviceRequest.count({ where: { engineerId } }),
            tx.visit.count({ where: { engineerId } }),
            tx.settlement.count({ where: { engineerId } }),
            tx.sparePartCustody.count({ where: { engineerId } }),
            tx.engineerSalary.count({ where: { engineerId } }),
            tx.warranty.count({ where: { engineerId } }),
          ]);

          return assignments + visits + settlements + custody + salaries + warranties > 0;
        });

        if (hasLinkedRecords) {
          return NextResponse.json(
            { error: "لا يمكن حذف هذا المستخدم لأنه لديه سجلات مرتبطة مثل الطلبات أو الزيارات أو المواد المخصصة." },
            { status: 409 }
          );
        }
      }
    }

    await auditTransaction(async (tx) => {
      const engineerProfile = await tx.engineer.findUnique({ where: { userId: id } });

      if (engineerProfile) {
        await tx.serviceRequest.updateMany({
          where: { engineerId: engineerProfile.id },
          data: { engineerId: null },
        });
        await tx.settlement.updateMany({
          where: { engineerId: engineerProfile.id },
          data: { engineerId: null },
        });
        await tx.warranty.updateMany({
          where: { engineerId: engineerProfile.id },
          data: { engineerId: null },
        });
        await tx.engineer.delete({ where: { id: engineerProfile.id } });
      }

      await tx.session.deleteMany({ where: { userId: id } });
      await tx.notification.deleteMany({
        where: { OR: [{ userId: id }, { senderId: id }] },
      });
      await recordAudit(tx, {
        entity: "User",
        entityId: id,
        action: "DELETE",
        before: {
          name: target.name,
          phone: target.phone,
          role: target.role,
          companyId: target.companyId,
          isActive: target.isActive,
        },
      });
      await tx.user.delete({ where: { id } });
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    // Anything else that still holds the row is a foreign key we do not know
    // about; say what that means instead of a bare failure.
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: string }).code : undefined;
    if (code === "P2003") {
      return NextResponse.json(
        {
          error: "لا يمكن حذف المستخدم لأنه مرتبط بسجلات أخرى في النظام (حركات أو مستندات مسجلة باسمه). أوقف الحساب بدل حذفه من نفس الشاشة.",
          code: "USER_HAS_HISTORY",
        },
        { status: 409 },
      );
    }
    return deleteFailureResponse(error);
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireSuperAdmin();
    if (!admin) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();

    const unknownField = rejectUnknownFields(body, ["name", "phone", "password", "role", "roleId", "companyId", "isActive"]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }

    // The columns this route works with, named: a full user row carries the
    // password hash, the sealed password and the session version, and nothing
    // here needs them.
    const target = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        role: true,
        companyId: true,
        isActive: true,
        displayPassword: true,
        engineer: { select: { id: true } },
      },
    });
    if (!target) {
      return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });
    }

    // Same rule as create: the general manager and the accountant both run the
    // whole book, so either may edit a user in any company and hand out any
    // role. Every other role touches its own company's accounts only.
    const actorIsGeneralManager = isGroupLevelAdminRole(admin.role);
    if (!actorIsGeneralManager) {
      if (!admin.companyId || target.companyId !== admin.companyId) {
        return NextResponse.json(
          { error: "لا يمكن تعديل مستخدم خارج شركتك. حسابك مرتبط بشركتك فقط.", code: "COMPANY_SCOPE_FORBIDDEN" },
          { status: 403 },
        );
      }
      const requestedRole = typeof body.role === "string" ? body.role : null;
      if (requestedRole === "GENERAL_MANAGER" || requestedRole === "COMPANY_MANAGER") {
        return NextResponse.json(
          { error: "تعيين مدير عام أو مدير شركة من صلاحية المدير العام وحده.", code: "ROLE_ASSIGN_FORBIDDEN" },
          { status: 403 },
        );
      }
      if (typeof body.roleId === "string" && body.roleId) {
        const requestedRoleRef = await prisma.role.findUnique({
          where: { id: body.roleId },
          select: { key: true },
        });
        if (requestedRoleRef && (requestedRoleRef.key === "GENERAL_MANAGER" || requestedRoleRef.key === "COMPANY_MANAGER")) {
          return NextResponse.json(
            { error: "تعيين مدير عام أو مدير شركة من صلاحية المدير العام وحده.", code: "ROLE_ASSIGN_FORBIDDEN" },
            { status: 403 },
          );
        }
      }
      if (typeof body.companyId === "string" && body.companyId && body.companyId !== admin.companyId) {
        return NextResponse.json(
          { error: "لا يمكن نقل مستخدم إلى شركة أخرى.", code: "COMPANY_SCOPE_FORBIDDEN" },
          { status: 403 },
        );
      }
    }


    if (target.id === admin.id && ("role" in body || "isActive" in body)) {
      return NextResponse.json(
        { error: "لا يمكنك تعديل دور أو حالة حسابك الشخصي" },
        { status: 400 }
      );
    }

    if (
      target.role === "GENERAL_MANAGER" &&
      (("role" in body && body.role !== "GENERAL_MANAGER") || body.isActive === false)
    ) {
      const otherActiveGm = await prisma.user.count({
        where: { role: "GENERAL_MANAGER", isActive: true, id: { not: target.id } },
      });
      if (otherActiveGm === 0) {
        return NextResponse.json(
          { error: "لا يمكن تعطيل أو تغيير دور آخر حساب مدير عام نشط", code: "LAST_GENERAL_MANAGER" },
          { status: 409 }
        );
      }
    }

    const data: Record<string, unknown> = {};

    if ("name" in body) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ error: "الاسم مطلوب" }, { status: 400 });
      }
      data.name = name;
    }

    if ("phone" in body) {
      const phoneCheck = checkEgyptPhone(body.phone);
      const phone = phoneCheck.ok ? phoneCheck.value : "";
      if (!phoneCheck.ok) {
        return NextResponse.json({ error: PHONE_ERROR_AR, code: "INVALID_PHONE", fieldErrors: { phone: PHONE_ERROR_AR } }, { status: 400 });
      }
      const existing = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
      if (existing && existing.id !== id) {
        return NextResponse.json({ error: "رقم التليفون مستخدم بالفعل", code: "DUPLICATE_PHONE" }, { status: 409 });
      }
      data.phone = phone;
    }

    if ("password" in body && body.password !== "") {
      const password = typeof body.password === "string" ? body.password : "";
      if (password.length < 6) {
        return NextResponse.json(
          { error: "كلمة المرور يجب أن تكون 6 أحرف على الأقل" },
          { status: 400 }
        );
      }
      data.passwordHash = await hash(password, 10);
      data.displayPassword = sealCredential(password);
      // A new password ends every session that was opened with the old one.
      data.tokenVersion = { increment: 1 };
    } else if (target.displayPassword && !isSealedCredential(target.displayPassword)) {
      // A row written before the column was sealed still holds the password in
      // the clear. Seal it the first time the account is saved, without
      // touching the value the admin can read back.
      data.displayPassword = sealCredential(target.displayPassword);
    }

    if ("roleId" in body) {
      // A custom role lives in the Role table; assigning it means setting the
      // link, which is what permissions resolve from. The enum column keeps a
      // base so the places that still compare it fail closed rather than open.
      const roleId = typeof body.roleId === "string" && body.roleId.trim() ? body.roleId.trim() : null;
      if (roleId) {
        const role = await prisma.role.findUnique({ where: { id: roleId }, select: { id: true, key: true } });
        if (!role) {
          const available = await prisma.role.findMany({ select: { name: true }, orderBy: { sortOrder: "asc" } });
          return NextResponse.json(
            {
              error: `الدور المختار غير موجود. الأدوار المتاحة: ${available.map((r) => r.name).join("، ")}`,
              code: "ROLE_NOT_FOUND",
            },
            { status: 400 },
          );
        }
        data.roleId = role.id;
        // The enum base follows the assigned role: a custom role is never a
        // general manager, an accountant or an engineer. Leaving the previous
        // base in place kept the old role's bypass on a user who had just been
        // moved to a custom role.
        data.role = ROLES.includes(role.key as never) ? (role.key as never) : "EMPLOYEE";
      } else {
        data.roleId = null;
      }
    }

    if ("role" in body) {
      if (!ROLES.includes(body.role)) {
        const available = await prisma.role.findMany({ select: { name: true }, orderBy: { sortOrder: "asc" } });
        return NextResponse.json(
          {
            error: `الدور غير صالح. الأدوار المتاحة: ${available.map((r) => r.name).join("، ")}`,
            code: "INVALID_ROLE",
          },
          { status: 400 },
        );
      }
      data.role = body.role;
      if (!("roleId" in body)) {
        const matchedRole = await prisma.role
          ?.findUnique?.({ where: { key: body.role }, select: { id: true } })
          ?.catch(() => null);
        if (matchedRole?.id) {
          data.roleId = matchedRole.id;
        }
      }
    }

    if ("isActive" in body) {
      if (typeof body.isActive !== "boolean") {
        return NextResponse.json({ error: "قيمة الحالة غير صالحة" }, { status: 400 });
      }
      data.isActive = body.isActive;
    }

    if ("companyId" in body) {
      const companyId =
        typeof body.companyId === "string" && body.companyId !== "" ? body.companyId : null;
      if (companyId) {
        const company = await prisma.company.findUnique({ where: { id: companyId } });
        if (!company) {
          return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 400 });
        }
      }
      data.companyId = companyId;
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "لا توجد بيانات للتحديث" }, { status: 400 });
    }

    // Same rule as create, applied to the state this edit leaves behind, and
    // only when the edit touches the role or the company. A user who already
    // holds a company-scoped role with no company is listed by
    // scripts/backfill-machine-companies.ts instead of being blocked from a
    // name or password change here.
    if ("role" in data || "roleId" in data || "companyId" in data) {
      const assignedRole = data.roleId
        ? await prisma.role.findUnique({ where: { id: String(data.roleId) }, select: { key: true, name: true } })
        : null;
      const resultingRoleKey = assignedRole?.key ?? ((data.role as string | undefined) ?? target.role);
      const resultingCompany = "companyId" in data ? (data.companyId as string | null) : target.companyId;
      if (!isGroupLevelRole(resultingRoleKey) && !resultingCompany) {
        return NextResponse.json(
          {
            error: `الدور «${assignedRole?.name ?? resultingRoleKey}» بيشتغل داخل شركة واحدة، فلازم يكون للمستخدم شركة. اختار الشركة قبل الحفظ، أو حوّله لدور على مستوى المجموعة.`,
            code: "COMPANY_REQUIRED_FOR_ROLE",
          },
          { status: 400 },
        );
      }
    }

    // Business rule: ENGINEER users always keep a matching engineer profile.
    // Role/status changes sync the profile (create / reactivate / deactivate).
    const newRole = (data.role as string | undefined) ?? target.role;
    const newActive = (data.isActive as boolean | undefined) ?? target.isActive;
    const roleChanged = "role" in data && data.role !== target.role;

    const user = await auditTransaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data,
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

      const profile = await tx.engineer.findUnique({ where: { userId: id } });
      if (newRole === "ENGINEER") {
        if (!profile) {
          await tx.engineer.create({ data: { userId: id, name: updated.name, isActive: newActive } });
        } else if (roleChanged || "isActive" in data) {
          await tx.engineer.update({ where: { id: profile.id }, data: { isActive: newActive } });
        }
      } else if (profile && (roleChanged || ("isActive" in data && !newActive))) {
        // Leaving the engineer role (or suspending the account) hides the
        // technician from assignment lists without destroying work history.
        await tx.engineer.update({ where: { id: profile.id }, data: { isActive: false } });
      }

      return updated;
    });

    return NextResponse.json(user);
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return NextResponse.json({ error: "رقم التليفون مستخدم بالفعل", code: "DUPLICATE_PHONE" }, { status: 409 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
