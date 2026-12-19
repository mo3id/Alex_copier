import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";

/**
 * The change log, read-only.
 *
 * There is no POST, PUT or DELETE here on purpose: the log is written by the
 * database layer for every write in the system, and nothing in the app can edit
 * or erase a row — not even an administrator.
 */
export async function GET(request: Request) {
  const user = await requirePageAccess("auditLog");
  if (!user) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const actorId = searchParams.get("actorId") ?? "";
  const entity = searchParams.get("entity") ?? "";
  const action = searchParams.get("action") ?? "";
  const screen = searchParams.get("screen") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const search = searchParams.get("q") ?? "";
  const limit = Math.min(Number(searchParams.get("limit") ?? 50) || 50, 200);

  const where: Record<string, unknown> = {};
  if (actorId) where.actorId = actorId;
  if (entity) where.entity = entity;
  if (action) where.action = action;
  if (screen) where.screen = { contains: screen };
  if (search) {
    where.OR = [
      { entityId: { contains: search } },
      { actorName: { contains: search } },
      { screen: { contains: search } },
    ];
  }
  if (from || to) {
    const createdAt: Record<string, Date> = {};
    if (from) createdAt.gte = new Date(`${from}T00:00:00`);
    if (to) createdAt.lte = new Date(`${to}T23:59:59.999`);
    where.createdAt = createdAt;
  }

  const [rows, total, entities, actors] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.groupBy({ by: ["entity"], _count: { _all: true }, orderBy: { entity: "asc" } }),
    prisma.auditLog.groupBy({ by: ["actorId", "actorName"], _count: { _all: true }, orderBy: { actorId: "asc" }, take: 200 }),
  ]);

  return NextResponse.json({
    total,
    limit,
    rows,
    entities: entities.map((row) => ({ entity: row.entity, count: row._count._all })),
    actors: actors
      .filter((row) => row.actorId)
      .map((row) => ({ id: row.actorId, name: row.actorName, count: row._count._all })),
  });
}
