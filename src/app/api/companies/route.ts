import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { reportCompanyIds } from "@/lib/company-scope";
import { isValidEmail } from "@/lib/validators";
import { REFERENCE_TAGS, cachedReference, invalidateReference } from "@/lib/reference-cache";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("companies");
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
        headers: { "Cache-Control": "private, max-age=30, stale-while-revalidate=60" },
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
        const [salesAgg, purchaseAgg, expenseAgg, salesReturnAgg, purchaseReturnAgg, settlementCount, salesCount, purchaseCount, purchaseShippingAgg] = await Promise.all([
          prisma.salesOrder.aggregate({
            where: { companyId: company.id },
            _sum: { total: true },
          }),
          prisma.purchaseOrder.aggregate({
            where: { companyId: company.id },
            _sum: { total: true },
          }),
          prisma.expense.aggregate({
            where: { companyId: company.id },
            _sum: { amount: true },
          }),
          prisma.returnTransaction.aggregate({
            where: { companyId: company.id, type: "SALE_RETURN" },
            _sum: { total: true },
          }),
          prisma.returnTransaction.aggregate({
            where: { companyId: company.id, type: "PURCHASE_RETURN" },
            _sum: { total: true },
          }),
          prisma.settlement.count({
            where: { companyId: company.id },
          }),
          prisma.salesOrder.count({
            where: { companyId: company.id },
          }),
          prisma.purchaseOrder.count({
            where: { companyId: company.id },
          }),
          // The purchases page and its export count what the company owes:
          // total + shippingCost. Summing `total` alone left the two pages
          // 50 apart, so the shipping is summed here too.
          prisma.purchaseOrder.aggregate({
            where: { companyId: company.id },
            _sum: { shippingCost: true },
          }),
        ]);

        const totalSales = salesAgg._sum?.total ?? 0;
        const purchaseShipping = purchaseShippingAgg._sum?.shippingCost ?? 0;
        const totalPurchases = (purchaseAgg._sum?.total ?? 0) + purchaseShipping;
        const totalExpenses = expenseAgg._sum?.amount ?? 0;
        const salesReturns = salesReturnAgg._sum?.total ?? 0;
        const purchaseReturns = purchaseReturnAgg._sum?.total ?? 0;

        // Income-statement style net profit (consistent with the per-company
        // financial report): sales − purchases − expenses − sales returns + purchase returns.
        const netProfit = totalSales - totalPurchases - totalExpenses - salesReturns + purchaseReturns;

        return {
          ...company,
          totalSales,
          purchaseShipping,
          totalPurchases,
          totalExpenses,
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
