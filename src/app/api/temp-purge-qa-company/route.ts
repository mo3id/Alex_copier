import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";

// TEMPORARY. Removes the QA trial company and everything it created, in
// dependency order, so the database is left exactly as it was before the test.
// Removed from the repo as soon as it has run once.
export async function POST(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const body = await request.json().catch(() => ({}));
  const companyId = typeof body?.companyId === "string" ? body.companyId : "";
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
  if (!company) return NextResponse.json({ error: "no company", code: "NOT_FOUND" }, { status: 404 });
  if (!company.name.startsWith("QA-")) {
    return NextResponse.json({ error: "only QA- companies", code: "REFUSED" }, { status: 400 });
  }
  const result = await prisma.$transaction(async (tx) => {
    const movements = await tx.stockMovement.deleteMany({ where: { OR: [{ warehouse: { companyId } }, { product: { companyId } }] } });
    const inventory = await tx.warehouseInventory.deleteMany({ where: { OR: [{ warehouse: { companyId } }, { product: { companyId } }] } });
    const products = await tx.product.deleteMany({ where: { companyId } });
    const warehouses = await tx.warehouse.deleteMany({ where: { companyId } });
    const items = await tx.journalEntryItem.deleteMany({ where: { journalEntry: { companyId } } });
    const entries = await tx.journalEntry.deleteMany({ where: { companyId } });
    const accounts = await tx.account.deleteMany({ where: { companyId } });
    const companyRow = await tx.company.delete({ where: { id: companyId } });
    return {
      movements: movements.count,
      inventory: inventory.count,
      products: products.count,
      warehouses: warehouses.count,
      items: items.count,
      entries: entries.count,
      accounts: accounts.count,
      company: companyRow.id,
    };
  }, { timeout: 60_000 });
  return NextResponse.json({ ok: true, ...result });
}
