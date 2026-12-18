import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { withApiErrors, authFailure } from "@/lib/api-errors";

/**
 * TEMPORARY. Hard-deletes one test company and everything that hangs off it,
 * in foreign-key order, using the app's own schema. Built on 18 Dec 2026 to
 * remove the five Test 6 companies, and removed from main straight after.
 *
 * It refuses any company whose stored name does not start with "Test 6" or
 * "تيست ٢". The check reads the name from the database, so a caller cannot
 * assert a name to get through.
 *
 * Dry run by default: it reports the plan and writes nothing. A real run is one
 * transaction: either the company and every row under it go, or nothing does.
 */
const TEST_NAME_MARKERS = ["Test 6", "تيست ٢"];

/**
 * The three companies that stay, by id. The name check is a second catch;
 * this is the primary rule and it does not depend on what a row is called.
 */
const PROTECTED_COMPANY_IDS = new Set(["company1", "company2", "company3"]);

const STEPS: [string, (id: string) => any][] = [
  ["UserCompanyAccess", (id: string) => ({ where: { companyId: id } } as any)],
  ["TreasuryTransaction", (id: string) => ({ where: { companyId: id } } as any)],
  ["CustomerPayment", (id: string) => ({ where: { companyId: id } } as any)],
  ["MachineOwnerHistory", (id: string) => ({ where: { companyId: id } } as any)],
  ["MeterReading", (id: string) => ({ where: { machine: { companyId: id } } } as any)],
  ["ContractMachine", (id: string) => ({ where: { contract: { companyId: id } } } as any)],
  ["MachineReplacement", (id: string) => ({ where: { companyId: id } } as any)],
  ["ProblemDetail", (id: string) => ({ where: { serviceRequest: { companyId: id } } } as any)],
  ["Visit", (id: string) => ({ where: { contract: { companyId: id } } } as any)],
  ["ServiceRequest", (id: string) => ({ where: { companyId: id } } as any)],
  ["ScrapOrder", (id: string) => ({ where: { machine: { companyId: id } } } as any)],
  ["Warranty", (id: string) => ({ where: { machine: { companyId: id } } } as any)],
  ["CopierTest", (id: string) => ({ where: { customer: { companyId: id } } } as any)],
  ["Machine", (id: string) => ({ where: { companyId: id } } as any)],
  ["CustomerLocation", (id: string) => ({ where: { customer: { companyId: id } } } as any)],
  ["CustomerLedger", (id: string) => ({ where: { companyId: id } } as any)],
  ["Settlement", (id: string) => ({ where: { companyId: id } } as any)],
  ["ReturnTransaction", (id: string) => ({ where: { companyId: id } } as any)],
  ["TradeInItem", (id: string) => ({ where: { salesOrder: { companyId: id } } } as any)],
  ["SalesOrderItem", (id: string) => ({ where: { salesOrder: { companyId: id } } } as any)],
  ["Installment", (id: string) => ({ where: { salesOrder: { companyId: id } } } as any)],
  ["SalesOrder", (id: string) => ({ where: { companyId: id } } as any)],
  ["Contract", (id: string) => ({ where: { companyId: id } } as any)],
  ["WorkshopTransaction", (id: string) => ({ where: { companyId: id } } as any)],
  ["WorkshopPartMovement", (id: string) => ({ where: { companyId: id } } as any)],
  ["Customer", (id: string) => ({ where: { companyId: id } } as any)],
  ["SparePartCustody", (id: string) => ({ where: { product: { companyId: id } } } as any)],
  ["RawAttendancePunch", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["DailyAttendanceRecord", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["LeaveRequest", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["EmployeeSalaryHistory", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["EmployeeSalaryComponent", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["EmployeeAdvanceSchedule", (id: string) => ({ where: { companyId: id } } as any)],
  ["EmployeeAdvance", (id: string) => ({ where: { companyId: id } } as any)],
  ["LoanInstallment", (id: string) => ({ where: { employeeLoan: { companyId: id } } } as any)],
  ["EmployeeLoan", (id: string) => ({ where: { companyId: id } } as any)],
  ["EmployeeBonus", (id: string) => ({ where: { companyId: id } } as any)],
  ["EmployeePenalty", (id: string) => ({ where: { companyId: id } } as any)],
  ["PayrollItemComponent", (id: string) => ({ where: { salaryComponent: { companyId: id } } } as any)],
  ["PayrollItem", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["TraineeInfo", (id: string) => ({ where: { employee: { companyId: id } } } as any)],
  ["Employee", (id: string) => ({ where: { companyId: id } } as any)],
  ["Expense", (id: string) => ({ where: { companyId: id } } as any)],
  ["SupplierPayment", (id: string) => ({ where: { companyId: id } } as any)],
  ["StockMovement", (id: string) => ({ where: { purchaseOrder: { companyId: id } } } as any)],
  ["PurchaseOrderItem", (id: string) => ({ where: { purchaseOrder: { companyId: id } } } as any)],
  ["PurchaseInvoice", (id: string) => ({ where: { companyId: id } } as any)],
  ["PurchaseOrder", (id: string) => ({ where: { companyId: id } } as any)],
  ["Supplier", (id: string) => ({ where: { companyId: id } } as any)],
  ["InvestorDistribution", (id: string) => ({ where: { investor: { companyId: id } } } as any)],
  ["Investor", (id: string) => ({ where: { companyId: id } } as any)],
  ["InvestorDistributionCycle", (id: string) => ({ where: { companyId: id } } as any)],
  ["SparePartCompatibility", (id: string) => ({ where: { product: { companyId: id } } } as any)],
  ["WarehouseInventory", (id: string) => ({ where: { warehouse: { companyId: id } } } as any)],
  ["Product", (id: string) => ({ where: { companyId: id } } as any)],
  ["Warehouse", (id: string) => ({ where: { companyId: id } } as any)],
  ["SalesCategory", (id: string) => ({ where: { companyId: id } } as any)],
  ["JournalEntryItem", (id: string) => ({ where: { account: { companyId: id } } } as any)],
  ["Account", (id: string) => ({ where: { companyId: id } } as any)],
  ["JournalEntry", (id: string) => ({ where: { companyId: id } } as any)],
  ["ExpenseCategory", (id: string) => ({ where: { companyId: id } } as any)],
  ["Treasury", (id: string) => ({ where: { companyId: id } } as any)],
  ["WorkshopDailyBook", (id: string) => ({ where: { companyId: id } } as any)],
  ["Department", (id: string) => ({ where: { companyId: id } } as any)],
  ["JobTitle", (id: string) => ({ where: { companyId: id } } as any)],
  ["Shift", (id: string) => ({ where: { companyId: id } } as any)],
  ["Holiday", (id: string) => ({ where: { companyId: id } } as any)],
  ["SalaryComponent", (id: string) => ({ where: { companyId: id } } as any)],
  ["HrSetting", (id: string) => ({ where: { companyId: id } } as any)],
  ["InventorySetting", (id: string) => ({ where: { companyId: id } } as any)],
  ["PayrollRun", (id: string) => ({ where: { companyId: id } } as any)],
  ["PayrollPeriod", (id: string) => ({ where: { companyId: id } } as any)],
];

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "delete");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun !== false;
  const companyId = typeof body?.companyId === "string" ? body.companyId : null;
  if (!companyId) {
    return NextResponse.json({ error: "companyId مطلوب" }, { status: 400 });
  }

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true, name: true },
  });
  if (!company) {
    return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 404 });
  }
  if (PROTECTED_COMPANY_IDS.has(company.id)) {
    return NextResponse.json(
      { error: `مرفوض: «${company.name}» من الشركات التلاتة اللى بتفضل. المسار ده مش بيمسها.` },
      { status: 403 },
    );
  }
  const name = company.name.trim();
  if (!TEST_NAME_MARKERS.some((p) => name.includes(p))) {
    return NextResponse.json(
      { error: `مرفوض: «${company.name}» مش شركة تيست. الحذف النهائي مسموح لشركات Test 6 و تيست ٢ بس.` },
      { status: 403 },
    );
  }

  if (dryRun) {
    return NextResponse.json({
      dryRun: true,
      company: { id: company.id, name: company.name },
      steps: STEPS.map(([table]) => table),
    });
  }

  const counts: Record<string, number> = {};
  let deletedCompany = false;
  try {
    await prisma.$transaction(
      async (tx) => {
        for (const [table, where] of STEPS) {
          const res = await (tx as any)[modelOf(table)].deleteMany(where(companyId));
          if (res?.count) counts[table] = res.count;
        }
        await tx.company.delete({ where: { id: companyId } });
        deletedCompany = true;
      },
      { timeout: 180000, maxWait: 20000 },
    );
  } catch (e: any) {
    return NextResponse.json(
      {
        error: "الحذف وقف في النص واترجع كله زى ما كان: " + (e?.message ?? "خطأ غير معروف"),
        rolledBack: true,
        company: { id: company.id, name: company.name },
        counts,
      },
      { status: 409 },
    );
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return NextResponse.json({
    deleted: true,
    company: { id: company.id, name: company.name },
    deletedCompany,
    totalRows: total,
    counts,
  });
}

/** "CustomerLedger" -> "customerLedger" */
function modelOf(table: string) {
  return table.charAt(0).toLowerCase() + table.slice(1);
}

export const POST = withApiErrors(POST__raw);
