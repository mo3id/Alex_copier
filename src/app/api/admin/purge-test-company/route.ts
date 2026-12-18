import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { withApiErrors, authFailure } from "@/lib/api-errors";

/**
 * TEMPORARY. Hard-deletes one test company and everything hanging off it, in
 * foreign-key order, using the app's own schema. Built on 18 Dec 2026 to remove
 * the five test companies, and removed from main straight after.
 *
 * Two guards, both read from the database rather than asserted by the caller:
 *   1. the three companies that stay are refused by id;
 *   2. the name must contain "Test 6" or "تيست ٢".
 *
 * Dry run by default. A real run is one transaction: either the company and
 * every row under it go, or nothing changes.
 */
const PROTECTED_COMPANY_IDS = new Set(["company1", "company2", "company3"]);
const TEST_NAME_MARKERS = ["Test 6", "تيست ٢"];

type Step = [string, "company"] | [string, "fk", string, string];

const STEPS: Step[] = [
  ["UserCompanyAccess", "company"],
  ["TreasuryTransaction", "company"],
  ["CustomerPayment", "company"],
  ["MachineOwnerHistory", "company"],
  ["MeterReading", "fk", "Machine", "machineId"],
  ["ContractMachine", "fk", "Contract", "contractId"],
  ["MachineReplacement", "company"],
  ["ProblemDetail", "fk", "ServiceRequest", "serviceRequestId"],
  ["Visit", "fk", "Contract", "contractId"],
  ["ServiceRequest", "company"],
  ["ScrapOrder", "fk", "Machine", "machineId"],
  ["Warranty", "fk", "Machine", "machineId"],
  ["CopierTest", "fk", "Customer", "customerId"],
  ["Machine", "company"],
  ["CustomerLocation", "fk", "Customer", "customerId"],
  ["CustomerLedger", "company"],
  ["Settlement", "company"],
  ["ReturnTransaction", "company"],
  ["TradeInItem", "fk", "SalesOrder", "salesOrderId"],
  ["SalesOrderItem", "fk", "SalesOrder", "salesOrderId"],
  ["Installment", "fk", "SalesOrder", "salesOrderId"],
  ["SalesOrder", "company"],
  ["Contract", "company"],
  ["WorkshopTransaction", "company"],
  ["WorkshopPartMovement", "company"],
  ["Customer", "company"],
  ["SparePartCustody", "fk", "Product", "productId"],
  ["RawAttendancePunch", "fk", "Employee", "employeeId"],
  ["DailyAttendanceRecord", "fk", "Employee", "employeeId"],
  ["LeaveRequest", "fk", "Employee", "employeeId"],
  ["EmployeeSalaryHistory", "fk", "Employee", "employeeId"],
  ["EmployeeSalaryComponent", "fk", "Employee", "employeeId"],
  ["EmployeeAdvanceSchedule", "company"],
  ["EmployeeAdvance", "company"],
  ["LoanInstallment", "fk", "EmployeeLoan", "loanId"],
  ["EmployeeLoan", "company"],
  ["EmployeeBonus", "company"],
  ["EmployeePenalty", "company"],
  ["PayrollItemComponent", "fk", "SalaryComponent", "salaryComponentId"],
  ["PayrollItem", "fk", "Employee", "employeeId"],
  ["TraineeInfo", "fk", "Employee", "employeeId"],
  ["Employee", "company"],
  ["Expense", "company"],
  ["SupplierPayment", "company"],
  ["StockMovement", "fk", "PurchaseOrder", "purchaseOrderId"],
  ["PurchaseOrderItem", "fk", "PurchaseOrder", "purchaseOrderId"],
  ["PurchaseInvoice", "company"],
  ["PurchaseOrder", "company"],
  ["Supplier", "company"],
  ["InvestorDistribution", "fk", "Investor", "investorId"],
  ["Investor", "company"],
  ["InvestorDistributionCycle", "company"],
  ["SparePartCompatibility", "fk", "Product", "sparePartId"],
  ["WarehouseInventory", "fk", "Warehouse", "warehouseId"],
  ["Product", "company"],
  ["Warehouse", "company"],
  ["SalesCategory", "company"],
  ["JournalEntryItem", "fk", "Account", "accountId"],
  ["Account", "company"],
  ["JournalEntry", "company"],
  ["ExpenseCategory", "company"],
  ["Treasury", "company"],
  ["WorkshopDailyBook", "company"],
  ["Department", "company"],
  ["JobTitle", "company"],
  ["Shift", "company"],
  ["Holiday", "company"],
  ["SalaryComponent", "company"],
  ["HrSetting", "company"],
  ["InventorySetting", "company"],
  ["PayrollRun", "company"],
  ["PayrollPeriod", "company"],
];

function modelOf(table: string) {
  return table.charAt(0).toLowerCase() + table.slice(1);
}

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "delete");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun !== false;
  const companyId = typeof body?.companyId === "string" ? body.companyId : null;
  if (!companyId) return NextResponse.json({ error: "companyId مطلوب" }, { status: 400 });

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true, name: true },
  });
  if (!company) return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 404 });

  if (PROTECTED_COMPANY_IDS.has(company.id)) {
    return NextResponse.json(
      { error: `مرفوض: «${company.name}» من الشركات التلاتة اللى بتفضل. المسار ده مش بيمسها.` },
      { status: 403 },
    );
  }
  const name = company.name.trim();
  if (!TEST_NAME_MARKERS.some((m) => name.includes(m))) {
    return NextResponse.json(
      { error: `مرفوض: «${company.name}» مش شركة تيست.` },
      { status: 403 },
    );
  }

  if (dryRun) {
    return NextResponse.json({
      dryRun: true,
      company: { id: company.id, name: company.name },
      steps: STEPS.map((s) => s[0]),
    });
  }

  const counts: Record<string, number> = {};
  try {
    await prisma.$transaction(
      async (tx) => {
        const ids: Record<string, string[]> = {};
        // Pass 1: collect the ids of every row that belongs to this company.
        for (const [table, kind] of STEPS) {
          if (kind !== "company") continue;
          const rows = await (tx as any)[modelOf(table)].findMany({
            where: { companyId },
            select: { id: true },
          });
          ids[table] = rows.map((r: { id: string }) => r.id);
        }
        // Pass 2: children before parents, so no foreign key stops halfway.
        for (const step of STEPS) {
          const table = step[0];
          const model = (tx as any)[modelOf(table)];
          if (step[1] === "company") {
            if (!ids[table]?.length) continue;
            const res = await model.deleteMany({ where: { companyId } });
            if (res?.count) counts[table] = res.count;
          } else {
            const parentIds = ids[step[2]] ?? [];
            if (!parentIds.length) continue;
            const res = await model.deleteMany({ where: { [step[3]]: { in: parentIds } } });
            if (res?.count) counts[table] = res.count;
          }
        }
        await tx.company.delete({ where: { id: companyId } });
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
    totalRows: total,
    counts,
  });
}

export const POST = withApiErrors(POST__raw);
