import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { denyUnlessSelfEngineer } from "@/lib/engineer-scope";
import { REFERENCE_TAGS, invalidateReference } from "@/lib/reference-cache";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("engineers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    // An engineer may open only their own record. This response carries the
    // engineer's customers, visits and settlement amounts, so without the check
    // any engineer could read any other engineer's earnings.
    const denied = await denyUnlessSelfEngineer(user, id);
    if (denied) return denied;

    const engineer = await prisma.engineer.findUnique({
      where: { id },
      include: {
        areas: true,
        skills: true,
        serviceRequests: {
          include: { customer: { select: { id: true, name: true } } },
          orderBy: { createdAt: "desc" },
        },
        visits: {
          include: { serviceRequest: { select: { requestNumber: true } } },
          orderBy: { visitedAt: "desc" },
          take: 50,
        },
        settlements: { select: { settlementNumber: true, amount: true, status: true, createdAt: true } },
        user: { select: { id: true, name: true, phone: true } },
      },
    });

    if (!engineer) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    return NextResponse.json(engineer);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("engineers", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const body = await request.json();
    const { areas, skills, ...data } = body;

    // Every field of the engineer row used to be writable from the client.
    // The writable ones are named here; anything else is refused by name.
    const unknownEngineerField = rejectUnknownFields(data, [
      "name",
      "phone",
      "email",
      "nationalId",
      "baseSalary",
      "transportAllowance",
      "commissionRate",
      "isActive",
      "userId",
      "accountPhone",
      "accountPassword",
    ]);
    if (unknownEngineerField) {
      return NextResponse.json(unknownEngineerField, { status: 400 });
    }

    const existing = await prisma.engineer.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المهندس غير موجود" }, { status: 404 });
    }

    // Link/unlink a login account to this engineer.
    let userId: string | null | undefined;
    if ("userId" in body) {
      if (typeof body.userId === "string" && body.userId !== "") {
        const linkedUser = await prisma.user.findUnique({ where: { id: body.userId }, select: { id: true, role: true } });
        if (!linkedUser) return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 400 });
        if (linkedUser.role !== "ENGINEER") {
          return NextResponse.json({ error: "الحساب المرتبط يجب أن يكون بدور مهندس" }, { status: 400 });
        }
        const taken = await prisma.engineer.findUnique({ where: { userId: linkedUser.id } });
        if (taken && taken.id !== id) {
          return NextResponse.json({ error: "هذا الحساب مرتبط بمهندس آخر" }, { status: 409 });
        }
        userId = linkedUser.id;
      } else {
        userId = null;
      }
    }

    if (areas) {
      await prisma.engineerArea.deleteMany({ where: { engineerId: id } });
    }
    if (skills) {
      await prisma.engineerSkill.deleteMany({ where: { engineerId: id } });
    }

    const engineer = await prisma.engineer.update({
      where: { id },
      data: {
        ...(userId !== undefined ? { userId } : {}),
        ...data,
        ...(Array.isArray(areas) && areas.length > 0 && {
          areas: {
            create: areas
              .map((a: string | { areaName?: string; isDefault?: boolean }) =>
                typeof a === "string"
                  ? { areaName: a.trim(), isDefault: true }
                  : { areaName: String(a?.areaName ?? "").trim(), isDefault: a?.isDefault ?? true },
              )
              .filter((a) => a.areaName.length > 0),
          },
        }),
        ...(skills && {
          skills: {
            create: skills.map((s: { modelType: string; skillLevel?: number }) => ({
              modelType: s.modelType,
              skillLevel: s.skillLevel ?? 1,
            })),
          },
        }),
      },
      include: {
        areas: true,
        skills: true,
        user: { select: { id: true, name: true, phone: true } },
      },
    });

    invalidateReference(REFERENCE_TAGS.engineers);
    return NextResponse.json(engineer);
  } catch (error: unknown) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      return NextResponse.json({ error: "هذا الحساب مرتبط بمهندس آخر" }, { status: 409 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("engineers", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const role = (actor as { role?: string }).role;
    if (!["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT", "WORKSHOP_MANAGER"].includes(role ?? "")) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    const { id } = await params;

    const result = await auditTransaction(async (tx) => {
      const engineer = await tx.engineer.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          user: { select: { id: true, role: true } },
        },
      });
      if (!engineer) {
        return { notFound: true as const };
      }

      // Engineers referenced by visits/requests must never vanish:
      // deactivate both the engineer and their linked login account.
      const [visits, requests] = await Promise.all([
        tx.visit.count({ where: { engineerId: id } }),
        tx.serviceRequest.count({ where: { engineerId: id } }),
      ]);
      if (visits > 0 || requests > 0) {
        await tx.engineer.update({ where: { id }, data: { isActive: false } });
        if (engineer.userId) {
          await tx.session.deleteMany({ where: { userId: engineer.userId } });
          await tx.user.update({ where: { id: engineer.userId }, data: { isActive: false } });
        }
        return {
          deactivated: true as const,
          message: "لا يمكن حذف مهندس له سجل عمل — تم تعطيل المهندس وحساب الدخول المرتبط به بدلًا من ذلك",
        };
      }

      // Order matters: delete Engineer first, then clean up the linked User.
      await tx.engineer.delete({ where: { id } });

      if (engineer.userId) {
        await tx.session.deleteMany({ where: { userId: engineer.userId } });
        if (engineer.user?.role === "ENGINEER") {
          const [settlements, verifiedSettlements, expenses, approvalLogs, employee] = await Promise.all([
            tx.settlement.count({ where: { collectedBy: engineer.userId } }),
            tx.settlement.count({ where: { verifiedBy: engineer.userId } }),
            tx.expense.count({ where: { paidBy: engineer.userId } }),
            tx.approvalLog.count({ where: { userId: engineer.userId } }),
            tx.employee.count({ where: { userId: engineer.userId } }),
          ]);
          if (settlements + verifiedSettlements + expenses + approvalLogs + employee === 0) {
            await tx.userCompanyAccess.deleteMany({ where: { userId: engineer.userId } });
            await tx.notification.deleteMany({
              where: { OR: [{ userId: engineer.userId }, { senderId: engineer.userId }] },
            });
            await tx.user.delete({ where: { id: engineer.userId } });
          } else {
            await tx.user.update({ where: { id: engineer.userId }, data: { isActive: false } });
          }
        } else {
          await tx.user.update({ where: { id: engineer.userId }, data: { isActive: false } });
        }
      }

      return { deactivated: false as const, message: "تم حذف المهندس وحساب الدخول المرتبط به" };
    });

    if ("notFound" in result) {
      return NextResponse.json({ error: "المهندس غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    invalidateReference(REFERENCE_TAGS.engineers);
    return NextResponse.json({ message: result.message, deactivated: result.deactivated });
  } catch (error) {
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
