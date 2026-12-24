import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin, requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { invalidatePermissionCache } from "@/lib/permissions-server";
import { isBuiltinRole } from "@/lib/permissions";

async function deny() {
  const authed = await requireAuth();
  return authFailure(authed);
}

type Params = { params: Promise<{ id: string }> };

async function PATCH__raw(request: Request, { params }: Params) {
  try {
    if (!(await requireSuperAdmin()) || !(await requirePageAccess("rolesPermissions"))) return deny();

    const { id } = await params;
    const role = await prisma.role.findUnique({ where: { id } });
    if (!role) {
      return NextResponse.json({ error: "الدور غير موجود — حدّث الصفحة.", code: "ROLE_NOT_FOUND" }, { status: 404 });
    }

    const body = await request.json();

    // A built-in role's name is fixed by the code: ENGINEER, SALES_EMPLOYEE and
    // EMPLOYEE are compared by key in scoping and account rules, so a rename
    // would leave the key pointing at nothing. Only the description is editable.
    // The guard is on the server because the screen is not the only caller.
    if (role.isSystem || isBuiltinRole(role.key)) {
      const description =
        typeof body.description === "string" ? body.description.trim() : role.description ?? "";
      if (typeof body.name === "string" && body.name.trim() !== role.name) {
        return NextResponse.json(
          { error: "أدوار النظام لا يمكن تغيير اسمها.", code: "SYSTEM_ROLE_RENAME" },
          { status: 403 }
        );
      }
      const updated = await prisma.role.update({ where: { id }, data: { description: description || null } });
      invalidatePermissionCache(id);
      return NextResponse.json({ id: updated.id, name: updated.name, description: updated.description });
    }

    const name = typeof body.name === "string" ? body.name.trim() : role.name;
    if (!name) {
      return NextResponse.json({ error: "اكتب اسم الدور الأول.", code: "ROLE_NAME_REQUIRED" }, { status: 400 });
    }
    const description =
      typeof body.description === "string" ? body.description.trim() : role.description ?? "";

    const updated = await prisma.role.update({
      where: { id },
      data: { name, description: description || null },
    });

    // A rename must reach cached permission sets, which are keyed by id.
    invalidatePermissionCache(id);

    return NextResponse.json({ id: updated.id, name: updated.name, description: updated.description });
  } catch (error) {
    console.error("PATCH /api/roles/[id] failed", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(_request: Request, { params }: Params) {
  try {
    if (!(await requireSuperAdmin()) || !(await requirePageAccess("rolesPermissions"))) return deny();

    const { id } = await params;
    const role = await prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { users: true } } },
    });
    if (!role) {
      return NextResponse.json({ error: "الدور غير موجود — حدّث الصفحة.", code: "ROLE_NOT_FOUND" }, { status: 404 });
    }

    if (role.isSystem || isBuiltinRole(role.key)) {
      return NextResponse.json(
        { error: "أدوار النظام لا يمكن حذفها.", code: "SYSTEM_ROLE_DELETE" },
        { status: 403 }
      );
    }

    if (role._count.users > 0) {
      return NextResponse.json(
        {
          // The count travels separately so the client can render "{count} users"
          // in the reader's language.
          error: "الدور مستخدم على مستخدمين — انقلهم لدور آخر الأول.", code: "ROLE_IN_USE",
          userCount: role._count.users,
        },
        { status: 409 }
      );
    }

    // RolePage and RoleActionPermission cascade from Role.
    await prisma.role.delete({ where: { id } });
    invalidatePermissionCache(id);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/roles/[id] failed", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
