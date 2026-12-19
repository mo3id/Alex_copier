import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";

/**
 * Temporary one-off: zero the customer ledger balances that have no sales
 * invoice behind them.
 *
 * Momen's decision on 19 Dec: the 270,011 sitting on 31 customers in القطاعي
 * with no invoice at all comes off the ledgers. The rows are exported first
 * (the caller passes the exported ids), and this refuses to touch a row that has
 * any sales order, cancelled or not, so it cannot swallow a real balance.
 *
 * Dry run unless `dryRun: false`.
 */
async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun !== false;
  const companyId = typeof body?.companyId === "string" ? body.companyId : "";
  const ledgerIds: string[] = Array.isArray(body?.ledgerIds)
    ? body.ledgerIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0)
    : [];
  if (!companyId || ledgerIds.length === 0) {
    return NextResponse.json({ error: "الشركة وقائمة السجلات مطلوبة.", code: "FIELDS_REQUIRED" }, { status: 400 });
  }

  const rows = await prisma.customerLedger.findMany({
    where: { id: { in: ledgerIds }, companyId },
    select: { id: true, customerId: true, balance: true, customer: { select: { name: true } } },
  });

  // A row with any sales order in this company is not one of these: refuse it
  // instead of zeroing a balance the invoices explain.
  const withOrders = await prisma.salesOrder.findMany({
    where: { companyId, customerId: { in: rows.map((r) => r.customerId) } },
    select: { customerId: true },
  });
  const customersWithOrders = new Set(withOrders.map((o) => o.customerId));
  const eligible = rows.filter((r) => !customersWithOrders.has(r.customerId) && Math.abs(Number(r.balance)) > 0.005);
  const refused = rows.filter((r) => customersWithOrders.has(r.customerId)).map((r) => ({ id: r.id, customer: r.customer?.name ?? r.customerId, balance: r.balance }));

  const total = Math.round(eligible.reduce((sum, r) => sum + Number(r.balance), 0) * 100) / 100;
  if (dryRun) {
    return NextResponse.json({ dryRun: true, eligible: eligible.length, total, refused, notFound: ledgerIds.length - rows.length });
  }

  const updated = await prisma.$transaction(
    async (tx) => {
      for (const row of eligible) {
        await tx.customerLedger.update({ where: { id: row.id }, data: { balance: 0 } });
      }
      return eligible.length;
    },
    { timeout: 30_000 },
  );

  const after = await prisma.customerLedger.aggregate({ where: { companyId }, _sum: { balance: true } });
  return NextResponse.json({
    ok: true,
    zeroed: updated,
    totalZeroed: total,
    refused,
    ledgerTotalAfter: Math.round(Number(after._sum.balance ?? 0) * 100) / 100,
    rows: eligible.map((r) => ({ id: r.id, customer: r.customer?.name ?? r.customerId, balance: r.balance })),
  }, { status: 201 });
}

export const POST = withApiErrors(POST__raw);
