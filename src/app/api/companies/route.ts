import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { reportCompanyIds } from "@/lib/company-scope";
import { loadCompanyIncomeStatement } from "@/lib/income-statement";
import { isValidEmail } from "@/lib/validators";
import { REFERENCE_TAGS, cachedReference, invalidateReference } from "@/lib/reference-cache";

async function GET__raw(request: Request) {
  try {
    // The plain list is what every picker reads (sales, purchases, expenses,
    // warehouses, the new-user form). A company-scoped employee has no
    // companies page, and asking for that page refused them — which left the
    // sales form with an empty company list, disabled treasury and warehouse
    // fields, and no way to create an invoice at all. The plain list carries no
    // financial figures, so any signed-in user may read it; it stays scoped to
    // their own company below. The financial list (`withFinance=1`) still needs
    // the companies page.
    let user = await requirePageAccess("companies");
    if (!user) {
      const authed = await requireAuth();
      if (!authed) return authFailure(authed);
      if (new URL(request.url).searchParams.get("withFinance") === "1") {
        return NextResponse.json(
          { error: "لا تملك صلاحية عرض ملخص الشركات المالي.", code: "FORBIDDEN" },
          { status: 403 },
        );
      }
      user = authed as unknown as NonNullable<typeof user>;
    }
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    // The plain list is what every picker uses (sales, purchases, expenses,
    // warehouses...). It carries no financial figures, so a user restricted to
    // one company's report cannot read the other companies' totals by calling
    // the API directly.
    const { searchParams } = new URL(request.url);
    if (searchParams.get("withFinance") !== "1") {
      // Every picker uses this list (sales, purchases, expenses, warehouses, the
      // new-user form...). It used to return every company to anyone holding the
      // companies page, so a company manager was offered companies the server
      // would refuse and could read the whole group's names. It follows the same
      // scope as the financial list.
      const allowed = reportCompanyIds(user);
      // A pick list that changes once a week, keyed by the reader's scope so one
      // company's list is never served to another's user.
      const scopeKey = `${allowed === null ? "all" : [...allowed].sort().join(",")}|${searchParams.get("includeArchived") === "1" ? "withArchived" : "live"}`;
      const companies = await cachedReference(
        ["companies", scopeKey],
        REFERENCE_TAGS.companies,
        () =>
          prisma.company.findMany({
            // Archived companies leave every picker; they are only listed when
            // the companies screen explicitly asks for them.
            where: {
              ...(allowed === null ? {} : { id: { in: allowed } }),
              ...(searchParams.get("includeArchived") === "1" ? {} : { archivedAt: null }),
            },
            orderBy: { createdAt: "desc" },
          }),
      );
      // The data cache saves the database read; this header is what saves the
      // request. Without it Next marks the response dynamic (the route reads
      // cookies to authorise) and the browser refetches every time, so the
      // saved read was invisible from outside. Private: the list depends on the
      // reader's scope, so it must never be shared by an edge cache.
      return NextResponse.json(companies, {
        headers: { "Cache-Control": "private, max-age=0, must-revalidate" },
      });
    }

    // The companies screen shows each company's financial summary, so it asks
    // for `withFinance=1`. Only the companies in the actor's report scope are
    // returned: a user granted one company does not even see the other cards.
    const allowed = reportCompanyIds(user);
    const companies = await prisma.company.findMany({
      where: allowed === null ? undefined : { id: { in: allowed } },
      orderBy: { createdAt: "desc" },
    });

    const companiesWithFinance = await Promise.all(
      companies.map(async (company) => {
        // The companies screen shows the same income statement as the company
        // report and the monthly report, from the same function: revenue net of
        // VAT, the cost of the goods actually sold from the books, expenses and
        // payroll. Its own arithmetic (revenue with VAT, purchases as cost) put
        // this screen 1,226 away from the monthly report for the same month, and
        // a manager who sees two profits for one month stops trusting both.
        const [income, settlementCount, salesCount, purchaseCount] = await Promise.all([
          loadCompanyIncomeStatement({ companyId: company.id }),
          prisma.settlement.count({ where: { companyId: company.id } }),
          prisma.salesOrder.count({ where: { companyId: company.id } }),
          prisma.purchaseOrder.count({ where: { companyId: company.id } }),
        ]);

        const totalSales = income.salesRevenueNet;
        const totalPurchases = income.purchasesCost;
        const totalExpenses = income.expenses;
        const salesReturns = income.salesReturns;
        const purchaseReturns = income.purchaseReturns;
        const netProfit = income.netProfit;

        return {
          ...company,
          totalSales,
          grossSales: income.grossSales,
          salesTax: income.salesTax,
          purchaseShipping: income.purchaseShippingCost,
          totalPurchases,
          costOfGoodsSold: income.costOfGoodsSold,
          cogsSource: income.cogsSource,
          totalExpenses,
          payrollCost: income.payrollCost,
          settlementsCollected: income.settlementsForProfit,
          salesReturns,
          purchaseReturns,
          totalSettlements: settlementCount,
          netProfit,
          counts: {
            salesOrders: salesCount,
            purchaseOrders: purchaseCount,
          },
        };
      })
    );

    return NextResponse.json(companiesWithFinance);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {

    const actor = await requireAction("companies", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    {
      const tooLong = nameTooLong(name, "اسم الشركة");
      if (tooLong) return NextResponse.json(tooLong, { status: 400 });
    }
    if (!name) {
      return NextResponse.json({ error: "اسم الشركة مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    const optionalText = (value: unknown): string | null =>
      typeof value === "string" && value.trim() !== "" ? value.trim() : null;

    // The email is used to reach the company, so a value that is not an address
    // is refused instead of stored as typed.
    const email = optionalText(body.email);
    if (email && !isValidEmail(email)) {
      return NextResponse.json(
        { error: "صيغة البريد الإلكتروني غير صحيحة", code: "INVALID_EMAIL", field: "email" },
        { status: 400 },
      );
    }

    const company = await prisma.company.create({
      data: {
        name,
        nameAr: optionalText(body.nameAr),
        taxNumber: optionalText(body.taxNumber),
        tradeRegister: optionalText(body.tradeRegister),
        address: optionalText(body.address),
        phone: optionalText(body.phone),
        email,
        logoUrl: optionalText(body.logoUrl),
      },
    });
    invalidateReference(REFERENCE_TAGS.companies);
    return NextResponse.json(company, { status: 201 });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002") {
      return NextResponse.json(
        { error: "اسم الشركة مستخدم بالفعل", code: "DUPLICATE_COMPANY_NAME" },
        { status: 409 },
      );
    }
    console.error("[companies] POST failed:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
