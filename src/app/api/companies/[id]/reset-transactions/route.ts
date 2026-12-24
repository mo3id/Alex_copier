import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { isCompanyResetEnabled, isConfirmationValid } from "@/lib/data-reset";

/**
 * Zero one company's numbers, and keep its master data.
 *
 * Go-live needs a clean start: every document, entry, voucher, payment, stock
 * movement and balance goes, while the customers, suppliers, employees,
 * products, treasuries, warehouses, chart of accounts and users stay so the
 * accountants can work the same day.
 *
 * Two rules shape this endpoint:
 *  - One transaction. A reset that half-runs leaves the books with documents
 *    deleted and entries behind, which is worse than not resetting at all.
 *  - Master data is never touched.
 *
 * GET previews the counts so the confirmation can show what is about to go.
 * POST runs it; GENERAL_MANAGER only, and the company's exact name.
 */
async function preview(companyId: string) {
  const [
    salesOrders, purchaseOrders, purchaseInvoices, settlements, expenses, returns,
    journalEntries, treasuryTransactions, customerPayments, supplierPayments,
    stockMovements, stockRows, advances, loans, payrollRuns, payrollItems,
    interCompanyInvoices, investorCycles, workshopTransactions, workshopBooks,
    supplierBalances, accountBalances,
  ] = await Promise.all([
    prisma.salesOrder.count({ where: { companyId } }),
    prisma.purchaseOrder.count({ where: { companyId } }),
    prisma.purchaseInvoice.count({ where: { companyId } }),
    prisma.settlement.count({ where: { companyId } }),
    prisma.expense.count({ where: { companyId } }),
    prisma.returnTransaction.count({ where: { companyId } }),
    prisma.journalEntry.count({ where: { companyId } }),
    prisma.treasuryTransaction.count({ where: { companyId } }),
    prisma.customerPayment.count({ where: { companyId } }),
    prisma.supplierPayment.count({ where: { companyId } }),
    prisma.stockMovement.count({ where: { warehouse: { companyId } } }),
    prisma.warehouseInventory.count({ where: { warehouse: { companyId } } }),
    prisma.employeeAdvance.count({ where: { companyId } }),
    prisma.employeeLoan.count({ where: { companyId } }),
    prisma.payrollRun.count({ where: { companyId } }),
    prisma.payrollItem.count({ where: { PayrollRun: { companyId } } }),
    prisma.interCompanyInvoice.count({ where: { OR: [{ fromCompanyId: companyId }, { toCompanyId: companyId }] } }),
    prisma.investorDistributionCycle.count({ where: { companyId } }),
    prisma.workshopTransaction.count({ where: { companyId } }),
    prisma.workshopDailyBook.count({ where: { companyId } }),
    prisma.supplierLedger.count({ where: { companyId, balance: { not: 0 } } }),
    prisma.account.count({ where: { companyId, balance: { not: 0 } } }),
  ]);

  const [customers, suppliers, employees, products, investors, treasuries, warehouses, accounts, users] = await Promise.all([
    prisma.customer.count({ where: { companyId } }),
    prisma.supplier.count({ where: { companyId } }),
    prisma.employee.count({ where: { companyId } }),
    prisma.product.count({ where: { companyId } }),
    prisma.investor.count({ where: { companyId } }),
    prisma.treasury.count({ where: { companyId } }),
    prisma.warehouse.count({ where: { companyId } }),
    prisma.account.count({ where: { companyId } }),
    prisma.userCompanyAccess.count({ where: { companyId } }),
  ]);

  return {
    willClear: {
      salesOrders, purchaseOrders, purchaseInvoices, settlements, expenses, returns,
      journalEntries, treasuryTransactions, customerPayments, supplierPayments,
      stockMovements, stockRows, advances, loans, payrollRuns, payrollItems,
      interCompanyInvoices, investorCycles, workshopTransactions, workshopBooks,
      supplierBalances, accountBalances,
    },
    willKeep: { customers, suppliers, employees, products, investors, treasuries, warehouses, accounts, users },
  };
}

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await requireRole("GENERAL_MANAGER");
  if (!admin) return authFailure(await requireAuth());
  const { id } = await params;
  const company = await prisma.company.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!company) return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ company, enabled: isCompanyResetEnabled(), ...(await preview(id)) });
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!isCompanyResetEnabled()) {
      return NextResponse.json({ error: "غير متاح", code: "DISABLED" }, { status: 404 });
    }

    const admin = await requireRole("GENERAL_MANAGER");
    if (!admin) return authFailure(await requireAuth());

    const { id } = await params;
    const company = await prisma.company.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!company) return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });

    // The caller has to type the company's name. The name is never echoed back
    // on failure, so a caller that never rendered the page cannot skip it.
    const body = await request.json().catch(() => null);
    if (!isConfirmationValid(body?.confirm, company.name)) {
      return NextResponse.json(
        { error: "لازم تكتب اسم الشركة بالظبط للتأكيد", code: "CONFIRMATION_REQUIRED" },
        { status: 400 },
      );
    }

    const before = await preview(id);

    // The books are not erased. A journal entry records something that happened
    // in the company's ledger, and the rule here is that a correction is a new
    // entry carrying its reason — so a company that has entries cannot be
    // "reset"; it is corrected. The refusal comes before anything is deleted.
    const postedEntries = await prisma.journalEntry.count({ where: { companyId: id } });
    if (postedEntries > 0) {
      return NextResponse.json(
        {
          error: `الشركة عندها ${postedEntries} قيد مرحّل، ومفيش تصفير بيقفل الدفتر. لو فيه حركة غلط، اعمل قيد تصحيح بالسبب — القيد الأصلي بيفضل في الدفتر.`,
          code: "COMPANY_HAS_JOURNAL_ENTRIES",
          entries: postedEntries,
        },
        { status: 409 },
      );
    }

    await auditTransaction(async (tx) => {

      // Vouchers first: they point at the documents below.
      await tx.treasuryTransactionAudit.deleteMany({ where: { companyId: id } });
      await tx.treasuryTransaction.deleteMany({ where: { companyId: id } });

      // Documents that own a voucher or an entry.
      await tx.returnTransaction.deleteMany({ where: { companyId: id } });
      await tx.settlement.deleteMany({ where: { companyId: id } });
      await tx.expense.deleteMany({ where: { companyId: id } });
      await tx.customerPayment.deleteMany({ where: { companyId: id } });
      await tx.supplierPayment.deleteMany({ where: { companyId: id } });

      // The books are never erased: the guard above refuses the whole reset once
      // the company has a posted entry, so there is nothing to delete here.

      // Stock: movements and the quantities they built.
      await tx.stockMovement.deleteMany({ where: { warehouse: { companyId: id } } });
      await tx.warehouseInventory.deleteMany({ where: { warehouse: { companyId: id } } });

      // Payroll and staff money.
      const advances = await tx.employeeAdvance.findMany({ where: { companyId: id }, select: { id: true } });
      if (advances.length) {
        await tx.employeeAdvanceSchedule.deleteMany({ where: { advanceId: { in: advances.map((a) => a.id) } } });
      }
      await tx.employeeAdvance.deleteMany({ where: { companyId: id } });
      await tx.employeeLoan.deleteMany({ where: { companyId: id } });
      await tx.employeeBonus.deleteMany({ where: { companyId: id } });
      await tx.employeePenalty.deleteMany({ where: { companyId: id } });
      const payrollRuns = await tx.payrollRun.findMany({ where: { companyId: id }, select: { id: true } });
      if (payrollRuns.length) {
        await tx.payrollItem.deleteMany({ where: { payrollRunId: { in: payrollRuns.map((r) => r.id) } } });
      }
      await tx.payrollRun.deleteMany({ where: { companyId: id } });

      // Investor profit cycles.
      const cycles = await tx.investorDistributionCycle.findMany({ where: { companyId: id }, select: { id: true } });
      if (cycles.length) {
        await tx.investorDistribution.deleteMany({ where: { cycleId: { in: cycles.map((c) => c.id) } } });
      }
      await tx.investorDistributionCycle.deleteMany({ where: { companyId: id } });

      // Workshop money movements, then the documents they hang on.
      await tx.workshopTransaction.deleteMany({ where: { companyId: id } });

      // An invoice between two companies is a document with a total; left behind it
      // keeps owing money to a company whose books are now empty.
      await tx.interCompanyInvoice.deleteMany({ where: { OR: [{ fromCompanyId: id }, { toCompanyId: id }] } });

      await tx.purchaseInvoice.deleteMany({ where: { companyId: id } });
      await tx.purchaseOrder.deleteMany({ where: { companyId: id } });
      await tx.salesOrder.deleteMany({ where: { companyId: id } });

      // The workshop's daily cash books carry their own balances, so they go too.
      await tx.workshopDailyBook.deleteMany({ where: { companyId: id } });

      // Every balance back to zero. Master data stays.
      await tx.customer.updateMany({ where: { companyId: id }, data: { totalDebt: 0, remainingDebt: 0 } });
      await tx.customerLedger.updateMany({ where: { companyId: id }, data: { balance: 0 } });
      // A supplier ledger row outliving its documents would keep the supplier owing money.
      await tx.supplierLedger.updateMany({ where: { companyId: id }, data: { balance: 0 } });
      await tx.treasury.updateMany({ where: { companyId: id }, data: { currentBalance: 0 } });
      // The chart of accounts shows this figure on the accounts screen; left alone it
      // would report money that no longer has a single entry behind it.
      await tx.account.updateMany({ where: { companyId: id }, data: { balance: 0 } });

    }, { timeout: 60_000, maxWait: 20_000 });

    // Read the counts after the commit: a preview inside the transaction sees
    // the rows it has not deleted yet and would report "nothing was cleared".
    const after = await preview(id);
    return NextResponse.json({
      ok: true,
      company,
      counts: { before: before.willClear, after: after.willClear, kept: after.willKeep },
    });
  } catch (error) {
    console.error("[companies/reset-transactions] POST failed:", error);
    return NextResponse.json({ error: "فشل تصفير بيانات الشركة" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
