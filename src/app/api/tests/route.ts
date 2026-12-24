import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseDayStart, parseDayEnd } from "@/lib/date-input";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { ownEngineerId } from "@/lib/engineer-scope";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * List every copier test with server-side search / filters / pagination.
 *
 * The table holds tens of thousands of rows, so filtering happens in Postgres
 * (the client only ever receives one page).
 *
 * Query params:
 *   q          free text → customer name, machine serial, engineer, statements, notes
 *   customerId exact customer
 *   engineerId exact engineer
 *   machineId  exact machine
 *   from,to    YYYY-MM-DD bounds on testDate (falls back to createdAt when testDate is null)
 *   image      "with" | "without"
 *   collected  "with" | "without"
 *   page       1-based page number (default 1)
 *   pageSize   rows per page (default 10, max 100)
 */
async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("copierTests");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const params = new URL(request.url).searchParams;
    const q = (params.get("q") ?? "").trim();
    const customerId = (params.get("customerId") ?? "").trim();
    const engineerId = (params.get("engineerId") ?? "").trim();
    const machineId = (params.get("machineId") ?? "").trim();
    const from = (params.get("from") ?? "").trim();
    const to = (params.get("to") ?? "").trim();
    const image = (params.get("image") ?? "").trim();
    const collected = (params.get("collected") ?? "").trim();
    const page = Math.max(1, Number(params.get("page")) || 1);
    // The list caps at 100 rows a page. An export has to walk the whole filter
    // result, so it may ask for bigger pages instead of making 170 round trips.
    const exportMode = params.get("export") === "1";
    const requestedPageSize = Number(params.get("pageSize")) || 10;
    const pageSize = exportMode
      ? Math.min(1000, Math.max(5, requestedPageSize))
      : Math.min(100, Math.max(5, requestedPageSize));

    // Engineers are scoped to the customers assigned to them (Customer.engineerId).
    const role = (user as { role?: string }).role;
    let myEngineerId: string | null = null;
    if (role === "ENGINEER") {
      myEngineerId = (await ownEngineerId((user as { id?: string }).id)) ?? "__none__";
    }

    const where: Record<string, unknown> = {};
    // A test row carries no company. It belongs to the company of the customer
    // it was recorded for, and that membership lives on the customer's ledger
    // rows, so the list follows it. Without this a company-scoped reader saw
    // every company's tests and the money collected on them.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const customerScope: Record<string, unknown> = {};
    if (myEngineerId) customerScope.engineerId = myEngineerId;
    if (scopeCompanyId) customerScope.ledgers = { some: { companyId: scopeCompanyId } };
    if (Object.keys(customerScope).length > 0) where.customer = customerScope;
    if (customerId) where.customerId = customerId;
    if (engineerId) where.engineerId = engineerId;
    // A test can be recorded without a machine, so "no machine" is a real
    // choice in the filter rather than an empty option.
    if (machineId === "__none__") where.machineId = null;
    else if (machineId) where.machineId = machineId;
    if (image === "with") where.imageUrl = { not: null };
    if (image === "without") where.imageUrl = null;
    if (collected === "with") where.collectedAmount = { gt: 0 };
    if (collected === "without") where.collectedAmount = null;

    if (from || to) {
      // testDate is nullable (imported rows) — bound those by their createdAt.
      const bounds: Record<string, Date> = {};
      const start = parseDayStart(from);
      const end = parseDayEnd(to);
      if (start) bounds.gte = start;
      if (end) bounds.lte = end;
      where.AND = [
        { OR: [{ testDate: bounds }, { AND: [{ testDate: null }, { createdAt: bounds }] }] },
      ];
    }

    if (q) {
      const like = { contains: q, mode: "insensitive" };
      where.OR = [
        { customer: { name: like } },
        { machine: { serialNumber: like } },
        { engineer: { name: like } },
        { repairStatement: like },
        { spareParts: like },
        { collectionNote: like },
        { notes: like },
      ];
    }

    const [total, rows, aggregate] = await Promise.all([
      prisma.copierTest.count({ where }),
      prisma.copierTest.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true } },
          engineer: { select: { id: true, name: true } },
          machine: { select: { id: true, serialNumber: true, model: true } },
        },
        orderBy: [{ testDate: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.copierTest.aggregate({
        where,
        _count: { _all: true },
        _sum: { collectedAmount: true, blackCounter: true, colorCounter: true },
      }),
    ]);

    return NextResponse.json({
      rows,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      summary: {
        total,
        collectedTotal: aggregate._sum.collectedAmount ?? 0,
        blackTotal: aggregate._sum.blackCounter ?? 0,
        colorTotal: aggregate._sum.colorCounter ?? 0,
      },
    });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
