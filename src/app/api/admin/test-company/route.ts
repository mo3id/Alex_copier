import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole } from "@/lib/auth-helpers";

/**
 * Removes a company created for a test, with the master data a reset keeps.
 * Refuses the three real companies by id, and needs the exact company name.
 */
const PROTECTED = new Set(["company1", "company2", "company3"]);

async function DELETE__raw(request: Request) {
  const admin = await requireRole("GENERAL_MANAGER");
  if (!admin) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  const confirm = searchParams.get("confirm") ?? "";
  if (!id) return NextResponse.json({ error: "id مطلوب" }, { status: 400 });
  if (PROTECTED.has(id)) return NextResponse.json({ error: "شركة حقيقية — ممنوع" }, { status: 403 });

  const company = await prisma.company.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!company) return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 404 });
  if (confirm.trim() !== company.name.trim()) {
    return NextResponse.json({ error: "اكتب اسم الشركة بالظبط" }, { status: 400 });
  }

  const counts = await prisma.$transaction(async (tx) => {
    const stock = await tx.stockMovement.deleteMany({ where: { warehouse: { companyId: id } } });
    const inv = await tx.warehouseInventory.deleteMany({ where: { warehouse: { companyId: id } } });
    const ledgers = await tx.customerLedger.deleteMany({ where: { companyId: id } });
    const customers = await tx.customer.deleteMany({ where: { companyId: id } });
    const suppliers = await tx.supplier.deleteMany({ where: { companyId: id } });
    const employees = await tx.employee.deleteMany({ where: { companyId: id } });
    const products = await tx.product.deleteMany({ where: { companyId: id } });
    const investors = await tx.investor.deleteMany({ where: { companyId: id } });
    const treasuries = await tx.treasury.deleteMany({ where: { companyId: id } });
    const warehouses = await tx.warehouse.deleteMany({ where: { companyId: id } });
    const accounts = await tx.account.deleteMany({ where: { companyId: id } });
    const access = await tx.userCompanyAccess.deleteMany({ where: { companyId: id } });
    await tx.company.delete({ where: { id } });
    return {
      stockMovements: stock.count, stockRows: inv.count, customerLedgers: ledgers.count, customers: customers.count,
      suppliers: suppliers.count, employees: employees.count, products: products.count, investors: investors.count,
      treasuries: treasuries.count, warehouses: warehouses.count, accounts: accounts.count, access: access.count,
    };
  });

  return NextResponse.json({ ok: true, company, counts });
}

export const DELETE = withApiErrors(DELETE__raw);
