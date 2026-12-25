import { withApiErrors, authFailure } from "@/lib/api-errors";
import { orderByOf, resolveSort } from "@/lib/list-sort";
import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { canPerformAction } from "@/lib/permissions-server";
import { generateStatementToken } from "@/lib/statement-token";
import { engineerCustomerScope } from "@/lib/engineer-scope";
import { canViewCompanyReport, companyScopeFilter, isGroupLevelRole, resolveCompanyId, type CompanyScopedActor } from "@/lib/company-scope";
import { buildCustomerCompanyBalances } from "@/lib/customer-company-balance";
import { balanceInCompany } from "@/lib/customer-scope-money";
import { customerCompanyTabWhere, noCompanyTabWhere } from "@/lib/customer-company-tabs";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const MAX_EXPORT_PAGE_SIZE = 1_000;

/** The columns the customers table draws. Ledgers, payments and locations are
 *  per-customer detail and load from /api/customers/[id] when a row is opened. */
const CUSTOMER_LIST_SELECT = {
  // The row's own company, so a company-scoped reader can be held to it even
  // when the customer has no ledger row in their company yet.
  companyId: true,
  id: true,
  name: true,
  companyName: true,
  contactPerson: true,
  phone: true,
  whatsapp: true,
  email: true,
  address: true,
  city: true,
  governorate: true,
  notes: true,
  taxNumber: true,
  tradeRegister: true,
  customerType: true,
  creditLimit: true,
  totalDebt: true,
  remainingDebt: true,
  paymentTerms: true,
  lastPaymentDate: true,
  engineerId: true,
  createdAt: true,
  statementToken: true,
  statementTokenExpiresAt: true,
  engineer: { select: { id: true, name: true } },
} as const;

/** The columns the customer list can be ordered by. */
const CUSTOMER_SORT_FIELDS = ["createdAt", "name", "lastPaymentDate", "totalDebt", "remainingDebt"] as const;

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("customers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    // Engineers only see their assigned customers (Customer.engineerId).
    let engineerFilter: { engineerId: string } | undefined;
    const role = (user as { role?: string }).role;
    if (role === "ENGINEER") {
      engineerFilter = await engineerCustomerScope(user);
    }
    // A sales employee tied to a company only sees that company's customers.
    // The link lives on the per-company ledger; a group-level user is unscoped.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    // companyScopeFilter answers null in two different situations: a group-level
    // reader (who is meant to see every company) and a reader whose role is
    // company-scoped but who has no company set (who was falling through to
    // "every company" as well). The role decides which one this is — the same
    // list the rest of the system uses for group-level roles, so a general
    // manager or an accountant is never caught here.
    // An engineer is scoped by assignment above, not by company, so they are not
    // part of this decision.
    if (!scopeCompanyId && !isGroupLevelRole(role) && role !== "ENGINEER") {
      return NextResponse.json(
        {
          error: "حسابك غير مرتبط بشركة، فلا يمكن عرض قائمة العملاء. حدّد شركة الحساب من شاشة المستخدمين ثم أعد المحاولة.",
          code: "COMPANY_REQUIRED",
        },
        { status: 403 },
      );
    }
    // One shared customer list across the whole group (client decision, 21/12):
    // a customer is not owned by a company, the company is recorded on the
    // movement. Filtering the list by the reader's company hid two thirds of the
    // customers from anyone scoped to one company.
    const companyFilter = undefined;
    const where = engineerFilter && companyFilter
      ? { AND: [engineerFilter, companyFilter] }
      : engineerFilter ?? companyFilter;
    // A dropdown only needs the id and the name. Eight screens were pulling the
    // whole customer list (with ledgers and payments) just to fill a select, so
    // they can ask for the light shape instead.
    const requestUrl = new URL(request?.url ?? "http://localhost/api/customers");
    const params = requestUrl.searchParams;
    // The tab parameter is still accepted so an old link does not break, but the
    // list is never split by company any more.
    const companyTab = "";
    const wantsLightShape = params.get("fields") === "id,name";
    if (wantsLightShape) {
      const q = (params.get("q") ?? "").trim();
      const rawLimit = Number(params.get("limit"));
      const take = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : undefined;
      const baseWhere =
        where;
      const lightWhere = q
        ? {
            ...(baseWhere ? { AND: [baseWhere] } : {}),
            name: { contains: q, mode: "insensitive" as const },
          }
        : baseWhere;
      const light = await prisma.customer.findMany({
        where: lightWhere,
        select: {
          id: true,
          name: true,
          ledgers: { select: { companyId: true } },
        },
        // The cash-sale customer (CASH-000) leads every picker; the rest follow
        // by name.
        orderBy: [{ code: { sort: "asc", nulls: "last" } }, { name: "asc" }],
        ...(take ? { take } : {}),
      });
      return NextResponse.json(
        light.map((c) => ({
          id: c.id,
          name: c.name,
          companyIds: [...new Set((c.ledgers ?? []).map((l) => l.companyId).filter(Boolean))],
        })),
      );
    }
    // The list itself is light: ledgers and payments are per-customer detail and
    // made the response grow with every customer ever created. Screens that show
    // a customer's balances or its payment history ask for them explicitly
    // (`?include=ledgers,payments`), and the customer detail route
    // (`/api/customers/[id]`) returns them for a single customer.
    const includeParam = params.get("include") ?? "";
    const wanted = new Set(includeParam.split(",").map((v) => v.trim()).filter(Boolean));
    const wantsLedgers = wanted.has("ledgers") || wanted.has("all");
    const wantsPayments = wanted.has("payments") || wanted.has("all");

    // The customers screen asks for one page and lets the server do the
    // filtering, counting and summing. A caller that sends none of this still
    // gets the whole list, the way the other screens and the reports expect.
    const q = (params.get("q") ?? "").trim();
    const typeFilter = (params.get("type") ?? "").trim();
    const isExport = params.get("export") === "1";
    const wantsPagedList =
      isExport || params.has("page") || params.has("pageSize") || q !== "" || typeFilter !== "" || companyTab !== "";

    if (wantsPagedList) {
      // Every filter is its own AND clause. They used to be spread into one
      // object, and the search clause's `OR` overwrote the company clause's
      // `OR` — so a company-scoped reader who typed in the search box got the
      // whole group's customers back. With separate clauses nothing can drop
      // another one, whatever the tab or the search says.
      const scopeClauses: Record<string, unknown>[] = [];
      if (where) scopeClauses.push(where);
      if (typeFilter) scopeClauses.push({ customerType: typeFilter });
      // The archived switch: 0 = the living rows (the screen's default), 1 = the
      // archived ones, all = both. A row that was archived used to leave every
      // list with no way back to it. It belongs to the base scope, not just the
      // list: the tab counters read the base and counted archived rows, so
      // «الكل (8)» sat above a table of 7.
      const archivedParam = (params.get("archived") ?? "").trim();
      if (archivedParam === "1") scopeClauses.push({ isActive: false });
      else if (archivedParam === "0") scopeClauses.push({ isActive: true });
      const baseWhere = scopeClauses.length > 0 ? { AND: scopeClauses } : {};

      const clauses = [...scopeClauses];
      if (q) {
        clauses.push({
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
            { phone: { contains: q } },
          ],
        });
      }
      // No company clause: every customer belongs to the one shared list.
      const listWhere = clauses.length > 0 ? { AND: clauses } : {};

      const requestedPage = Number(params.get("page"));
      const requestedSize = Number(params.get("pageSize"));
      const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;
      // Keep normal table and detail-enriched requests on the existing cap.
      const exportOnly = isExport && !wantsPayments && !wantsLedgers;
      const limit = exportOnly ? MAX_EXPORT_PAGE_SIZE : MAX_PAGE_SIZE;
      const pageSize = Number.isFinite(requestedSize) && requestedSize > 0
        ? Math.min(Math.floor(requestedSize), limit)
        : DEFAULT_PAGE_SIZE;

      // The columns this list can be ordered by, and the default: newest first.
      const sort = resolveSort(params, CUSTOMER_SORT_FIELDS, { field: "createdAt", dir: "desc" });
      const orderBy = orderByOf(sort, {
        createdAt: { createdAt: "desc" },
        name: { name: "asc" },
        lastPaymentDate: { lastPaymentDate: "desc" },
        totalDebt: { totalDebt: "desc" },
        remainingDebt: { remainingDebt: "desc" },
      });

      // The page guard above already read the session and resolved this user's
      // permissions. Asking requireAction again paid for a second session read
      // and a second permission resolution on every request; the answer is
      // already in hand, so it is checked against the same matrix directly.
      const canViewDebts = canPerformAction(user.permissions, "customers", "viewDebts");
      if (exportOnly) {
        // Skip list-card aggregates and include only the fields the workbook uses.
        const [total, items] = await Promise.all([
          prisma.customer.count({ where: listWhere }),
          prisma.customer.findMany({
            where: listWhere,
            select: {
              id: true, name: true, phone: true, email: true, city: true, governorate: true,
              customerType: true, isActive: true, engineer: { select: { name: true } },
              lastPaymentDate: true, ledgers: { select: { companyId: true, balance: true } },
              creditLimit: canViewDebts, totalDebt: canViewDebts, remainingDebt: canViewDebts,
            },
            orderBy: [orderBy, { id: "desc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ]);
        const rows = items.map(({ ledgers, ...customer }) => {
          const row: Record<string, unknown> = {
            ...customer,
            companyIds: [...new Set((ledgers ?? []).map((ledger) => ledger.companyId).filter(Boolean))],
            ledgers: ledgers ?? [],
          };
          // The same money rule as the table: a scoped reader exports his own
          // company's balance, never the customer's total across the group.
          if (scopeCompanyId) {
            row.remainingDebt = balanceInCompany(ledgers, scopeCompanyId);
            delete row.totalDebt;
            delete row.creditLimit;
          }
          return row;
        });
        const exportIds = rows.flatMap((row) => (row.companyIds as string[] | undefined) ?? []);
        const labelIds = [...new Set(exportIds)];
        const labels = labelIds.length
          ? await prisma.company.findMany({ where: { id: { in: labelIds } }, select: { id: true, name: true, nameAr: true } })
          : [];
        const labelOf = new Map(labels.map((company) => [company.id, company.nameAr || company.name]));
        const rowsWithNames = rows.map((row) => ({
          ...row,
          companyNames: ((row.companyIds as string[] | undefined) ?? []).map((id) => ({ id, name: labelOf.get(id) ?? id })),
        }));
        return NextResponse.json({ items: rowsWithNames, total, page, pageSize });
      }
      // The tabs count customers by the company on the row and by the company
      // their movements belong to. Counting only the movements put every
      // customer that has a company but no ledger row under «بدون شركة».
      const tabCompanyIds = (await prisma.company.findMany({ select: { id: true } })).map((c) => c.id);
      // The money above the table follows the same scope as the row the reader
      // may see. A company-scoped reader used to get the group's sums next to a
      // table his own company filter had emptied — another company's figures
      // standing over «لا توجد بيانات». His company's ledger rows answer for his
      // own cards, and the group answers only for a group-level reader.
      const moneyScope = scopeCompanyId
        ? { customer: listWhere, companyId: scopeCompanyId }
        : null;
      const [total, items, allCount, noCompanyCount, companyTabCounts, remaining, debtors, credit] = await Promise.all([
        prisma.customer.count({ where: listWhere }),
        prisma.customer.findMany({
          where: listWhere,
          select: {
            ...CUSTOMER_LIST_SELECT,
            // Which companies the row belongs to is small and the table shows it;
            // the balances behind it stay in the detail call.
            // The balance per company travels with the row: the table shows the
            // reader's company figure, not a total across companies he cannot see.
            ledgers: { select: { companyId: true, balance: true } },
            ...(wantsLedgers ? {} : {}),
            ...(wantsPayments ? { payments: { orderBy: { paymentDate: "desc" }, take: 1 } } : {}),
          },
          // The order applies to the whole filtered set before the page window,
          // and only a column this list offers is accepted.
          orderBy: [orderBy, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.customer.count({ where: baseWhere }),
        prisma.customer.count({ where: { AND: [baseWhere, noCompanyTabWhere()] } }),
        Promise.all(
          tabCompanyIds.map(async (companyId) => ({
            companyId,
            count: await prisma.customer.count({
              where: { AND: [baseWhere, customerCompanyTabWhere(companyId)] },
            }),
          })),
        ),
        moneyScope
          ? prisma.customerLedger.aggregate({ where: moneyScope, _sum: { balance: true } })
          : prisma.customer.aggregate({ where: listWhere, _sum: { remainingDebt: true } }),
        moneyScope
          ? prisma.customerLedger.count({ where: { ...moneyScope, balance: { gt: 0 } } })
          : prisma.customer.count({ where: { AND: [listWhere, { remainingDebt: { gt: 0 } }] } }),
        moneyScope
          ? prisma.customerLedger.aggregate({
              where: { ...moneyScope, balance: { lt: 0 } },
              _sum: { balance: true },
              _count: { _all: true },
            })
          : prisma.customer.aggregate({
              where: { AND: [listWhere, { remainingDebt: { lt: 0 } }] },
              _sum: { remainingDebt: true },
              _count: { _all: true },
            }),
      ]);

      // The two sums come from different tables depending on the scope, so the
      // field they live in differs too. Read each one where it belongs.
      const totalRemaining = moneyScope
        ? Number((remaining as { _sum: { balance: number | null } })._sum.balance ?? 0)
        : Number((remaining as { _sum: { remainingDebt: number | null } })._sum.remainingDebt ?? 0);
      const totalCredit = moneyScope
        ? Number((credit as { _sum: { balance: number | null } })._sum.balance ?? 0)
        : Number((credit as { _sum: { remainingDebt: number | null } })._sum.remainingDebt ?? 0);

      const tabCounts: Record<string, number> = { "": allCount, __no_company__: noCompanyCount };
      for (const row of companyTabCounts) {
        tabCounts[row.companyId] = row.count;
      }

      // Every row of the shared list is shown, including to a company-scoped
      // reader: the list is one across the group (client decision, 21/12), and
      // hiding rows here left the cards counting seven customers over a table
      // that said «لا توجد بيانات». What stays scoped is the money: the balance
      // a row shows, and the sums on the cards, are the reader's own company's.
      const rows = items.map(({ statementToken: _t, statementTokenExpiresAt: _e, ledgers: _l, ...rest }) => {
        void _t;
        void _e;
        // A flat list of company ids instead of the ledger rows they come from.
        const companyIds = [...new Set((_l ?? []).map((ledger) => ledger.companyId).filter((id): id is string => Boolean(id)))];
        // The per-company balances travel too: the table shows the reader's
        // company figure instead of a total across companies he cannot see.
        const withCompanies: Record<string, unknown> = { ...rest, companyIds, ledgers: _l ?? [] };
        // On a scoped reader the balance is his company's, taken from that
        // company's ledger row. The customer's own running total across every
        // company (remainingDebt, totalDebt, creditLimit) is a group figure and
        // is not sent to him at all.
        if (scopeCompanyId) {
          withCompanies.remainingDebt = balanceInCompany(_l, scopeCompanyId);
          delete withCompanies.totalDebt;
          delete withCompanies.creditLimit;
        }
        if (!canViewDebts) {
          const { remainingDebt: _r, totalDebt: _d, creditLimit: _c, ...withoutDebt } = withCompanies as Record<string, unknown> & {
            remainingDebt?: unknown;
            totalDebt?: unknown;
            creditLimit?: unknown;
          };
          void _r;
          void _d;
          void _c;
          return withoutDebt;
        }
        return withCompanies;
      });

      // The companies a row belongs to travel with their names. The screen used
      // to look the id up in the companies list it had loaded, and a
      // company-scoped reader only loads his own company — so his customers
      // column printed «company1» instead of «شركة جملة آلات».
      const labelIds = [...new Set(rows.flatMap((row) => (row as { companyIds?: string[] }).companyIds ?? []))];
      const labels = labelIds.length
        ? await prisma.company.findMany({
            where: { id: { in: labelIds } },
            select: { id: true, name: true, nameAr: true },
          })
        : [];
      const labelOf = new Map(labels.map((company) => [company.id, company.nameAr || company.name]));
      const rowsWithNames = rows.map((row) => ({
        ...(row as Record<string, unknown>),
        companyNames: ((row as { companyIds?: string[] }).companyIds ?? []).map((id) => ({
          id,
          name: labelOf.get(id) ?? id,
        })),
      }));

      return NextResponse.json({
        items: rowsWithNames,
        total,
        page,
        pageSize,
        stats: {
          totalRemaining: canViewDebts ? totalRemaining : 0,
          debtorsCount: canViewDebts ? debtors : 0,
          creditCount: canViewDebts ? credit._count._all : 0,
          totalCredit: canViewDebts ? -totalCredit : 0,
        },
        tabs: { counts: tabCounts, all: allCount },
      });
    }

    const archivedOnly = (params.get("archived") ?? "").trim();
    const plainWhere =
      archivedOnly === "1"
        ? { ...(where ?? {}), isActive: false }
        : archivedOnly === "0"
          ? { ...(where ?? {}), isActive: true }
          : where;
    const customers = await prisma.customer.findMany({
      where: plainWhere,
      include: {
        locations: true,
        // A caller that needs the balance rows asks for `ledgers`. Everyone else
        // only needs to know which companies a customer belongs to, so the link
        // is read as a single column instead of the whole ledger row.
        ledgers: wantsLedgers ? true : { select: { companyId: true } },
        engineer: { select: { id: true, name: true } },
        ...(wantsPayments ? { payments: { orderBy: { paymentDate: "desc" }, take: 1 } } : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    // Debt figures are their own permission: a role can hold the customer list
    // without being allowed to see what each customer owes. When it is missing
    // the fields are left out of the payload entirely rather than zeroed, so a
    // screen cannot render a confident "0 ج.م" that means "hidden".
    const canViewDebts = canPerformAction(user.permissions, "customers", "viewDebts");
    const safeCustomers = customers.map(({ statementToken: _t, statementTokenExpiresAt: _e, ...rest }) => {
      void _t;
      void _e;
      if (!canViewDebts) {
        const { remainingDebt: _r, totalDebt: _d, creditLimit: _c, ...withoutDebt } = rest as Record<string, unknown> & {
          remainingDebt?: unknown;
          totalDebt?: unknown;
          creditLimit?: unknown;
        };
        void _r;
        void _d;
        void _c;
        return withoutDebt;
      }
      return rest;
    });
    // Without `ledgers` the caller still needs the company links; they arrive as
    // the same flat list the paged response uses, so the balances screen keeps
    // its tabs without paying for the ledger rows.
    const shaped = wantsLedgers
      ? safeCustomers
      : safeCustomers.map((customer) => {
          const row = customer as { ledgers?: Array<{ companyId: string | null }> };
          const { ledgers, ...rest } = row;
          return {
            ...rest,
            companyIds: [...new Set((ledgers ?? []).map((ledger) => ledger.companyId).filter((id): id is string => Boolean(id)))],
          };
        });

    // The balances screen shows one column per company. Building it from the
    // movements here (five queries for the whole page, not one per customer)
    // keeps it on the same source as the statement instead of the drifted
    // CustomerLedger cache.
    if (wanted.has("companyBalances") && canViewDebts) {
      const debtRows = shaped as Array<{
        id: string;
        remainingDebt?: number;
        companyId?: string | null;
        companyIds?: string[];
      }>;
      const balances = await buildCustomerCompanyBalances(
        debtRows.map((customer) => ({
          id: customer.id,
          remainingDebt: customer.remainingDebt ?? 0,
          companyId: customer.companyId ?? null,
          ledgerCompanyIds: customer.companyIds ?? [],
        })),
      );
      return NextResponse.json(
        shaped.map((customer) => {
          const computed = balances.get((customer as { id: string }).id);
          return {
            ...customer,
            companyBalances: computed?.byCompany ?? [],
            unallocatedBalance: computed?.unallocated ?? 0,
          };
        }),
      );
    }
    return NextResponse.json(shaped);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("customers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    // One phone rule for the whole app: an Egyptian mobile, stored locally.
    // The field used to take anything — «abc» and «12» were saved as customers.
    const phoneCheck = checkEgyptPhone(body.phone);
    if (!phoneCheck.ok) {
      return NextResponse.json(
        { error: phoneCheck.error, code: "INVALID_PHONE", fieldErrors: { phone: phoneCheck.error } },
        { status: 400 },
      );
    }
    const whatsappCheck = checkEgyptPhone(body.whatsapp);
    if (!whatsappCheck.ok) {
      return NextResponse.json(
        { error: whatsappCheck.error, code: "INVALID_PHONE", fieldErrors: { whatsapp: whatsappCheck.error } },
        { status: 400 },
      );
    }
    if (typeof body.email === "string" && body.email.trim() && !isValidEmail(body.email)) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.", code: "INVALID_EMAIL", fieldErrors: { email: "بريد إلكتروني غير صالح" } },
        { status: 400 },
      );
    }
    const { companyId, name, phone, email, address, customerType, taxNumber, creditLimit, companyName, contactPerson, whatsapp, city, governorate, gpsLat, gpsLng, tradeRegister, paymentTerms, totalDebt, remainingDebt, notes, engineerId } = body;

    if (!name || typeof name !== "string" || name.trim() === "") {
      return NextResponse.json({ error: "اسم العميل مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    const tooLong = nameTooLong(name, "اسم العميل");
    if (tooLong) return NextResponse.json(tooLong, { status: 400 });


    // The type reaches Prisma directly, so an unknown value used to fail the
    // whole insert with a database error the accountant could not read.
    if (customerType !== undefined && customerType !== null && customerType !== "") {
      const allowed = ["INDIVIDUAL", "COMPANY"];
      if (!allowed.includes(String(customerType))) {
        return NextResponse.json(
          {
            error: "نوع العميل غير معروف — اختار «فرد» أو «شركة».",
            code: "INVALID_CUSTOMER_TYPE",
            fieldErrors: { customerType: "مطلوب: فرد أو شركة" },
          },
          { status: 400 },
        );
      }
    }

    if (engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: String(engineerId) }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }

    // The dialog lets one customer belong to more than one company, and the
    // create path used to read only the singular companyId — so the second
    // company picked was dropped. Every ticked company is now validated and
    // gets its own ledger row; the first one is the customer's main company.
    const requestedCompanyIds = Array.isArray(body.companyIds)
      ? [...new Set(body.companyIds.map((id: unknown) => String(id)).filter(Boolean))]
      : [];

    // A company-scoped user always files the customer under their own company,
    // so the ledger row exists and the customer never lands in the "no company"
    // limbo. A group-level user keeps whatever they picked (which may be none).
    const resolvedCompanyId = resolveCompanyId(
      actor as CompanyScopedActor,
      companyId ? String(companyId) : (requestedCompanyIds.length > 0 ? String(requestedCompanyIds[0]) : null),
    );

    if (resolvedCompanyId) {
      const company = await prisma.company.findUnique({ where: { id: resolvedCompanyId }, select: { id: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
    }

    const customer = await prisma.customer.create({
      data: {
        name: name.trim(),
        companyId: resolvedCompanyId ?? undefined,
        statementToken: generateStatementToken(),
        phone: phoneCheck.value || undefined,
        email: email ?? undefined,
        address: address ?? undefined,
        customerType: customerType ?? undefined,
        taxNumber: taxNumber ?? undefined,
        creditLimit: creditLimit != null ? Number(creditLimit) : undefined,
        companyName: companyName ?? undefined,
        contactPerson: contactPerson ?? undefined,
        whatsapp: whatsappCheck.value || undefined,
        city: city ?? undefined,
        governorate: governorate ?? undefined,
        gpsLat: gpsLat != null ? Number(gpsLat) : undefined,
        gpsLng: gpsLng != null ? Number(gpsLng) : undefined,
        tradeRegister: tradeRegister ?? undefined,
        paymentTerms: paymentTerms ?? undefined,
        notes: notes != null && String(notes).trim() !== "" ? String(notes).trim() : undefined,
        engineerId: engineerId ? String(engineerId) : undefined,
        totalDebt: totalDebt != null ? Math.max(0, Number(totalDebt)) : 0,
        remainingDebt: remainingDebt != null ? Math.max(0, Number(remainingDebt)) : (totalDebt != null ? Math.max(0, Number(totalDebt)) : 0),
      },
      include: {
        locations: true,
        ledgers: true,
      },
    });

    const ledgerCompanyIds = [...new Set([resolvedCompanyId, ...requestedCompanyIds].filter(Boolean))] as string[];
    for (const ledgerCompanyId of ledgerCompanyIds) {
      if (!canViewCompanyReport(actor as CompanyScopedActor, ledgerCompanyId)) {
        return NextResponse.json({ error: "مش ممكن تضيف العميل لشركة مش تابعة لك", code: "CROSS_COMPANY" }, { status: 403 });
      }
      const company = await prisma.company.findUnique({ where: { id: ledgerCompanyId }, select: { id: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة — اختر شركة من القائمة.", code: "COMPANY_NOT_FOUND", field: "companyIds" }, { status: 400 });
      }
      await prisma.customerLedger.upsert({
        where: { customerId_companyId: { customerId: customer.id, companyId: ledgerCompanyId } },
        update: {},
        create: { customerId: customer.id, companyId: ledgerCompanyId, balance: 0 },
      });
    }

    const customerWithLedger = await prisma.customer.findUnique({
      where: { id: customer.id },
      include: { locations: true, ledgers: true },
    });

    return NextResponse.json(customerWithLedger ?? customer, { status: 201 });
  } catch (error) {
    // A refusal an accountant cannot act on is a dead button. Say what failed.
    console.error("[customers:POST] failed:", error);
    const detail = error instanceof Error ? error.message : "";
    return NextResponse.json(
      {
        error: `تعذر حفظ العميل. لم يتم حفظ أي بيانات.${detail ? ` السبب: ${detail}` : " أعد المحاولة، ولو تكرر أرسل لنا وقت المحاولة."}`,
        code: "CREATE_FAILED",
      },
      { status: 500 },
    );
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
