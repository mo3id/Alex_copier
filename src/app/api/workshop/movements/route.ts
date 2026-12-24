import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { parseEgyptDateTimeLocal } from "@/lib/datetime";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { z } from "zod";

const createSchema = z.object({
  date: z.string().min(1, "التاريخ مطلوب"),
  engineerId: z.string().optional().nullable(),
  engineerName: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  description: z.string().min(1, "البيان مطلوب"),
  requestedBy: z.string().optional().nullable(),
  movementType: z.enum(["REPLACEMENT", "RETURN"]),
  performedById: z.string().optional().nullable(),
  performedByName: z.string().optional().nullable(),
});

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("workshop");
    if (!user) {
      // A signed-in user without workshop access gets 403, not 401: asking the
      // page guard twice always answered "no" and made a permission problem
      // look like a signed-out session.
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") || "";
    const movementType = searchParams.get("movementType") || "";
    const engineerId = searchParams.get("engineerId") || "";
    const customerId = searchParams.get("customerId") || "";
    const dateFrom = searchParams.get("dateFrom") || "";
    const dateTo = searchParams.get("dateTo") || "";
    const receiptStatus = searchParams.get("receiptStatus") || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get("pageSize") || "20", 10)));

    const where: Record<string, unknown> = { deletedAt: null };
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor, searchParams.get("companyId"));
    if (scopeCompanyId) where.companyId = scopeCompanyId;

    if (search) {
      where.OR = [
        { description: { contains: search, mode: "insensitive" } },
        { customerName: { contains: search, mode: "insensitive" } },
        { engineerName: { contains: search, mode: "insensitive" } },
        { requestedBy: { contains: search, mode: "insensitive" } },
      ];
    }
    if (movementType) where.movementType = movementType;
    if (engineerId) where.engineerId = engineerId;
    if (customerId) where.customerId = customerId;
    if (dateFrom || dateTo) {
      where.date = {};
      if (dateFrom) (where.date as Record<string, string>).gte = new Date(dateFrom).toISOString();
      if (dateTo) (where.date as Record<string, string>).lte = new Date(dateTo).toISOString();
    }
    if (receiptStatus === "received") where.receivedAt = { not: null };
    if (receiptStatus === "pending") where.receivedAt = null;

    // The four cards above the table count the rows the table is showing, so
    // they are computed from the same `where` the list uses. They used to be
    // counted in the page from whatever the first load had fetched, which left
    // «إجمالي الحركات» at 4 while the filtered table showed 3.
    const [total, movements, byType] = await Promise.all([
      prisma.workshopPartMovement.count({ where }),
      prisma.workshopPartMovement.findMany({
        where,
        include: {
          engineer: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true } },
          performedBy: { select: { id: true, name: true } },
          receivedBy: { select: { id: true, name: true } },
        },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.workshopPartMovement.groupBy({
        by: ["movementType"],
        where,
        _count: { _all: true },
      }),
    ]);

    // A «مستلم» filter already means nothing is pending; asking for the
    // unreceived rows inside that filter would answer the wrong question.
    const pendingReceipt =
      receiptStatus === "received"
        ? 0
        : await prisma.workshopPartMovement.count({ where: { ...where, receivedAt: null } });

    const typeRows = byType as unknown as { movementType: string; _count: { _all: number } }[];
    const countOfType = (type: string) =>
      typeRows.find((row) => row.movementType === type)?._count?._all ?? 0;

    return NextResponse.json({
      data: movements,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      stats: {
        total,
        sales: countOfType("SALE"),
        replacements: countOfType("REPLACEMENT"),
        returns: countOfType("RETURN"),
        pendingReceipt,
      },
    });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("workshop", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "بيانات غير صحيحة", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const movement = await prisma.workshopPartMovement.create({
      data: {
        ...parsed.data,
        date: parseEgyptDateTimeLocal(parsed.data.date),
        performedById: parsed.data.performedById || actor.id,
        performedByName: parsed.data.performedByName || (actor as { name?: string }).name || null,
        companyId: actor.companyId || null,
        createdById: actor.id,
      },
      include: {
        engineer: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true } },
        performedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
      },
    });

    return NextResponse.json(movement, { status: 201 });
  } catch (error) {
    console.error("Create movement error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
