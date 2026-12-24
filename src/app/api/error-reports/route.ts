import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { apiError, withApiErrors } from "@/lib/api-errors";
import { recordAudit } from "@/lib/audit";

const reportSchema = z.object({
  code: z.string().min(1).max(80),
  messageAr: z.string().max(1000),
  messageEn: z.string().max(1000),
  hintAr: z.string().max(1000).optional(),
  hintEn: z.string().max(1000).optional(),
  requestId: z.string().max(80).optional(),
  path: z.string().max(300).optional(),
  action: z.string().max(120).optional(),
  details: z.string().max(2000).optional(),
  at: z.string().max(60).optional(),
  source: z.enum(["api", "client"]).optional(),
});

/**
 * Anyone (including users on public statement links) can report a failed
 * action. The payload is validated and stored so support can act on it.
 */
async function POST__raw(request: Request) {
  try {
    const parsed = reportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return apiError("VALIDATION_FAILED", {
        ar: "بيانات البلاغ غير صالحة. أعد محاولة الإرسال من نافذة تفاصيل الخطأ.",
        en: "Invalid report payload. Retry from the error details dialog.",
      });
    }
    const actor = await requireAuth();
    const payload = parsed.data;
    const report = await prisma.errorReport.create({
      data: {
        code: payload.code,
        // A report a user sent from the error dialog is not a server fault and
        // not a refusal: it keeps its own kind so the inbox can show the three
        // apart.
        kind: "USER",
        messageAr: payload.messageAr,
        messageEn: payload.messageEn,
        hintAr: payload.hintAr,
        hintEn: payload.hintEn,
        requestId: payload.requestId,
        path: payload.path,
        action: payload.action,
        details: payload.details,
        userId: actor?.id,
        userPhone:
          typeof actor === "object" &&
          actor !== null &&
          "phone" in actor &&
          typeof actor.phone === "string"
            ? actor.phone
            : undefined,
      },
    });
    return NextResponse.json({ id: report.id }, { status: 201 });
  } catch (error) {
    console.error("[error-reports:POST]", error);
    return apiError("CREATE_FAILED");
  }
}

/** Only users with settings access can read the report inbox. */
async function GET__raw(request: Request) {
  try {
    const actor = await requireAction("errorReports", "view");
    if (!actor) return apiError("FORBIDDEN");
    const { searchParams } = new URL(request.url);
    // No filter means no filter: the inbox used to open on «new faults only»,
    // so a resolved refusal was invisible until someone guessed the right
    // combination of two dropdowns.
    const status = searchParams.get("status") || "ALL";
    const kind = searchParams.get("kind") || "ALL";
    const where = {
      ...(status === "ALL" ? {} : { status }),
      ...(kind === "ALL" ? {} : { kind }),
    };
    const pageSize = Math.min(Math.max(Number(searchParams.get("pageSize") ?? 25) || 25, 10), 200);
    const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
    const [reports, total] = await Promise.all([
      prisma.errorReport.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.errorReport.count({ where }),
    ]);
    return NextResponse.json({
      reports,
      total,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (error) {
    console.error("[error-reports:GET]", error);
    return apiError("FETCH_FAILED");
  }
}

/**
 * Clearing the inbox is a deliberate act: it removes exactly the records the
 * person is looking at (status + kind), never a wider sweep than the filter on
 * screen.
 */
async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("errorReports", "delete");
    if (!actor) return apiError("FORBIDDEN");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") || "ALL";
    const kind = searchParams.get("kind") || "ALL";
    const where = {
      ...(status === "ALL" ? {} : { status }),
      ...(kind === "ALL" ? {} : { kind }),
    };
    // Clearing the inbox destroys the only copy of what broke, and it used to
    // leave no trace at all: three real reports were wiped on 22/12 and the log
    // had nothing to say about it. What is about to go is read first and written
    // to the change log, so the log answers «مين مسح إيه وامتى».
    const doomed = await prisma.errorReport.findMany({
      where,
      take: 200,
      select: { id: true, code: true, kind: true, status: true, path: true, createdAt: true },
    });
    const result = await prisma.errorReport.deleteMany({ where });
    if (result.count > 0) {
      await recordAudit(prisma as never, {
        entity: "ErrorReport",
        action: "DELETE",
        before: {
          reason: "مسح المعروض من شاشة بلاغات الأخطاء",
          deletedRecords: doomed.map((row) => ({
            code: row.code,
            kind: row.kind,
            status: row.status,
            path: row.path,
            at: row.createdAt,
          })),
          deletedCount: result.count,
        },
      });
    }
    return NextResponse.json({ deleted: result.count });
  } catch (error) {
    console.error("[error-reports:DELETE]", error);
    return apiError("DELETE_FAILED");
  }
}

export const GET = withApiErrors(GET__raw);
export const DELETE = withApiErrors(DELETE__raw);
export const POST = withApiErrors(POST__raw);
