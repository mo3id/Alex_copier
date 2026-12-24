import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireSuperAdmin, requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { isBuiltinRole, isIrreducibleRole } from "@/lib/permissions";

/** Reject non-admins with the same shape the rest of the app uses. */
async function deny() {
  const authed = await requireAuth();
  return authFailure(authed);
}

const KEY_REGEX = /^[a-z][a-z0-9_]{1,40}$/;

async function GET__raw() {
  try {
    if (!(await requireSuperAdmin()) || !(await requirePageAccess("rolesPermissions"))) return deny();

    const [roles, totalPages, totalActions] = await Promise.all([
      prisma.role.findMany({
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        include: {
          _count: { select: { users: true } },
          pages: { where: { canView: true }, select: { pageId: true } },
          actionPermissions: { where: { isAllowed: true }, select: { actionId: true } },
        },
      }),
      prisma.page.count({ where: { isActive: true } }),
      prisma.action.count({ where: { isActive: true } }),
    ]);

    return NextResponse.json(
      roles.map((role) => {
        const full = isIrreducibleRole(role.key);
        return {
          id: role.id,
          key: role.key,
          name: role.name,
          description: role.description,
          isSystem: role.isSystem,
          // What the screen may offer, computed from the key as well as the
          // column: a row whose isSystem never got set is still a built-in role
          // and the server refuses to change it.
          protected: role.isSystem || isBuiltinRole(role.key),
          sortOrder: role.sortOrder,
          userCount: role._count.users,
          pageCount: full ? totalPages : role.pages.length,
          actionCount: full ? totalActions : role.actionPermissions.length,
        };
      })
    );
  } catch (error) {
    console.error("GET /api/roles failed", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    if (!(await requireSuperAdmin()) || !(await requirePageAccess("rolesPermissions"))) return deny();

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const key = typeof body.key === "string" ? body.key.trim().toLowerCase() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";

    if (!name) {
      return NextResponse.json(
        { error: "اكتب اسم الدور الأول.", code: "ROLE_NAME_REQUIRED" },
        { status: 400 }
      );
    }
    if (!KEY_REGEX.test(key)) {
      return NextResponse.json(
        {
          error: "مفتاح الدور غير صالح — استخدم حروفاً إنجليزية وأرقاماً.", code: "ROLE_KEY_INVALID",
        },
        { status: 400 }
      );
    }

    // Keys are compared by the rest of the code exactly as stored, so a second
    // row that differs only in case ("accountant" next to "ACCOUNTANT") is a
    // shadow role: it looks like the real one in the list, carries no
    // permissions, and nobody is told. Refuse it, and refuse the reserved keys
    // the code owns outright.
    if (isBuiltinRole(key.toUpperCase())) {
      return NextResponse.json(
        {
          error: `المفتاح «${key}» يخص دور نظام موجود ولا يمكن استخدامه لدور جديد. اختر مفتاحاً مختلفاً.`,
          code: "ROLE_KEY_RESERVED",
        },
        { status: 409 }
      );
    }

    const existing = await prisma.role.findFirst({
      where: { key: { equals: key, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) {
      return NextResponse.json(
        { error: "فيه دور تاني بنفس المفتاح. اختر مفتاحاً مختلفاً.", code: "ROLE_KEY_TAKEN" },
        { status: 409 }
      );
    }

    // Copy the starting permissions from a chosen role so the new role is
    // useful immediately instead of granting nothing.
    const copyFrom = typeof body.copyFromKey === "string" ? body.copyFromKey : null;
    const source = copyFrom ? await prisma.role.findUnique({ where: { key: copyFrom } }) : null;

    const role = await auditTransaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          key,
          name,
          description: description || null,
          isSystem: false,
          sortOrder: 900,
        },
      });

      if (source) {
        const [sourcePages, sourceActions] = await Promise.all([
          tx.rolePage.findMany({ where: { roleId: source.id, canView: true } }),
          tx.roleActionPermission.findMany({ where: { roleId: source.id, isAllowed: true } }),
        ]);
        if (sourcePages.length > 0) {
          await tx.rolePage.createMany({
            data: sourcePages.map((p) => ({ roleId: created.id, pageId: p.pageId, canView: true })),
          });
        }
        if (sourceActions.length > 0) {
          await tx.roleActionPermission.createMany({
            data: sourceActions.map((a) => ({ roleId: created.id, actionId: a.actionId, isAllowed: true })),
          });
        }
      }

      return created;
    });

    return NextResponse.json({ id: role.id, key: role.key, name: role.name }, { status: 201 });
  } catch (error) {
    console.error("POST /api/roles failed", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
