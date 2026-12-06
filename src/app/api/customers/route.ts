import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { generateStatementToken } from "@/lib/statement-token";
import { engineerCustomerScope } from "@/lib/engineer-scope";
import { companyScopeFilter, resolveCompanyId, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("customers");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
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
    // A customer saved without a company has no ledger row at all. Filtering on
    // "has a ledger in my company" hid exactly those customers from every
    // company-scoped role — the row was in the database, the toast said it was
    // saved, and the list stayed empty. A customer with no ledger belongs to
    // nobody yet, so it is shown to everyone until a company claims it.
    const companyFilter = scopeCompanyId
      ? { OR: [{ ledgers: { some: { companyId: scopeCompanyId } } }, { ledgers: { none: {} } }] }
      : undefined;
    const where = engineerFilter && companyFilter
      ? { AND: [engineerFilter, companyFilter] }
      : engineerFilter ?? companyFilter;
    // A dropdown only needs the id and the name. Eight screens were pulling the
    // whole customer list (with ledgers and payments) just to fill a select, so
    // they can ask for the light shape instead.
    const wantsLightShape = new URL(request?.url ?? "http://localhost/api/customers").searchParams.get("fields") === "id,name";
    if (wantsLightShape) {
      const light = await prisma.customer.findMany({
        where,
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      return NextResponse.json(light);
    }
    // The list itself is light: ledgers and payments are per-customer detail and
    // made the response grow with every customer ever created. Screens that show
    // a customer's balances or its payment history ask for them explicitly
    // (`?include=ledgers,payments`), and the customer detail route
    // (`/api/customers/[id]`) returns them for a single customer.
    const includeParam = new URL(request?.url ?? "http://localhost/api/customers").searchParams.get("include") ?? "";
    const wanted = new Set(includeParam.split(",").map((v) => v.trim()).filter(Boolean));
    const wantsLedgers = wanted.has("ledgers") || wanted.has("all");
    const wantsPayments = wanted.has("payments") || wanted.has("all");
    const customers = await prisma.customer.findMany({
      where,
      include: {
        locations: true,
        ...(wantsLedgers ? { ledgers: true } : {}),
        engineer: { select: { id: true, name: true } },
        ...(wantsPayments ? { payments: { orderBy: { paymentDate: "desc" }, take: 1 } } : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    // Debt figures are their own permission: a role can hold the customer list
    // without being allowed to see what each customer owes. When it is missing
    // the fields are left out of the payload entirely rather than zeroed, so a
    // screen cannot render a confident "0 ج.م" that means "hidden".
    const canViewDebts = !!(await requireAction("customers", "viewDebts"));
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
    return NextResponse.json(safeCustomers);
  } catch {
    return NextResponse.json({ error: "Failed to fetch customers" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("customers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const body = await request.json();
    const { companyId, name, phone, email, address, customerType, taxNumber, creditLimit, companyName, contactPerson, whatsapp, city, governorate, gpsLat, gpsLng, tradeRegister, paymentTerms, totalDebt, remainingDebt, notes, engineerId } = body;

    if (!name || typeof name !== "string" || name.trim() === "") {
      return NextResponse.json({ error: "اسم العميل مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    if (engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: String(engineerId) }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }

    // A company-scoped user always files the customer under their own company,
    // so the ledger row exists and the customer never lands in the "no company"
    // limbo. A group-level user keeps whatever they picked (which may be none).
    const resolvedCompanyId = resolveCompanyId(
      actor as CompanyScopedActor,
      companyId ? String(companyId) : null,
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
        statementToken: generateStatementToken(),
        phone: phone ?? undefined,
        email: email ?? undefined,
        address: address ?? undefined,
        customerType: customerType ?? undefined,
        taxNumber: taxNumber ?? undefined,
        creditLimit: creditLimit != null ? Number(creditLimit) : undefined,
        companyName: companyName ?? undefined,
        contactPerson: contactPerson ?? undefined,
        whatsapp: whatsapp ?? undefined,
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

    if (resolvedCompanyId) {
      await prisma.customerLedger.upsert({
        where: { customerId_companyId: { customerId: customer.id, companyId: resolvedCompanyId } },
        update: {},
        create: { customerId: customer.id, companyId: resolvedCompanyId, balance: 0 },
      });
    }

    const customerWithLedger = await prisma.customer.findUnique({
      where: { id: customer.id },
      include: { locations: true, ledgers: true },
    });

    return NextResponse.json(customerWithLedger ?? customer, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Failed to create customer" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
