import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { resolveSort } from "@/lib/list-sort";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { companyScopeFilter, canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";

/** The columns the supplier list can be ordered by. */
const SUPPLIER_SORT_FIELDS = ["name", "balance", "ordersCount"] as const;

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("suppliers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const params = request ? new URL(request.url).searchParams : new URLSearchParams();
    const requestedCompanyId = params.get("companyId");
    const scopedCompanyId = companyScopeFilter(user as CompanyScopedActor, requestedCompanyId);
    // Search and company filter run in the database, not in the browser: the
    // list used to arrive whole and get filtered on screen, so the counts above
    // the table described the rows that happened to be loaded.
    const q = (params.get("q") ?? "").trim();
    const pageParam = params.get("page");
    const pageSize = Math.min(Math.max(Number(params.get("pageSize") ?? 25) || 25, 5), 200);
    const page = Math.max(1, Math.floor(Number(pageParam ?? 1)) || 1);
    const searchWhere = q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { contactName: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
            { phone: { contains: q } },
            { company: { name: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {};
    // 0 = living rows, 1 = archived, all = both. Archived rows stay reachable.
    const archivedParam = (new URL(request?.url ?? "http://localhost/api/suppliers").searchParams.get("archived") ?? "").trim();
    const archivedClause = archivedParam === "1" ? { isActive: false } : archivedParam === "0" ? { isActive: true } : {};
    const suppliers = await prisma.supplier.findMany({
      where: {
        ...(scopedCompanyId ? { companyId: scopedCompanyId } : {}),
        ...searchWhere,
        ...archivedClause,
      },
      include: {
        company: true,
        // The opening balance the books carry for this supplier (2001). It is
        // the only place a supplier's balance can come from before his first
        // invoice, and the statement and the list both have to read it.
        ledgers: { select: { balance: true, companyId: true } },
        purchaseOrders: {
          where: { status: { notIn: ["DRAFT", "CANCELLED"] } },
          select: { id: true, supplierId: true, companyId: true, total: true, orderDate: true, createdAt: true, notes: true, status: true },
          orderBy: { orderDate: "desc" },
        },
        returns: {
          where: { status: { in: ["APPROVED", "COMPLETED"] } },
          select: { id: true, supplierId: true, purchaseOrderId: true, returnNumber: true, total: true, createdAt: true, status: true, product: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
        },
        payments: {
          select: { id: true, supplierId: true, companyId: true, purchaseOrderId: true, amount: true, paymentDate: true, paymentMethod: true, docNumber: true, notes: true, createdAt: true },
          orderBy: { paymentDate: "desc" },
        },
        treasuryTransactions: {
          where: { partyType: "SUPPLIER", status: "POSTED" },
          select: {
            id: true,
            supplierId: true,
            companyId: true,
            voucherType: true,
            voucherNumber: true,
            amount: true,
            transactionDate: true,
            description: true,
            reversedTransactionId: true,
            createdAt: true,
          },
          orderBy: { transactionDate: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const enriched = suppliers.map((s) => {
      const reversedIds = new Set(
        (s.treasuryTransactions ?? [])
          .map((t) => t.reversedTransactionId)
          .filter((id): id is string => Boolean(id)),
      );
      const treasuryReceipts = (s.treasuryTransactions ?? [])
        .filter((t) => t.voucherType === "RECEIPT" && !t.reversedTransactionId && !reversedIds.has(t.id))
        .map((t) => ({
          id: `treasury-${t.id}`,
          supplierId: s.id,
          companyId: t.companyId,
          purchaseOrderId: null,
          amount: -t.amount,
          paymentDate: t.transactionDate,
          paymentMethod: "RECEIPT",
          docNumber: t.voucherNumber,
          notes: `استلام نقدية من المورد: ${t.description}`,
          createdAt: t.createdAt,
        }));
      const mergedPayments = [...s.payments, ...treasuryReceipts].sort(
        (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime(),
      );
      const totalPurchases = s.purchaseOrders.reduce((sum, o) => sum + (o.total || 0), 0);
      const totalPayments = mergedPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
      const returnsTotal = s.returns.reduce((sum, r) => sum + (r.total || 0), 0);
      // The balance must NOT subtract returnsTotal again: approving a purchase
      // return already reduces the order total it came from, so the returned
      // value is out of totalPurchases. Proven on a test supplier: order 2,000,
      // return 1,000 approved -> order total 1,000, returnsTotal 1,000, and the
      // payable is 1,000. Subtracting returns here made it 0.
      // SupplierLedger keeps the sign the books use (a payable is negative),
      // and the screen's balance is positive when the company owes him.
      const openingBalance = -Number((s.ledgers ?? []).reduce((sum, row) => sum + Number(row.balance || 0), 0));
      const balance = totalPurchases - totalPayments + openingBalance;
      const ordersCount = s.purchaseOrders.length;
      const paymentsCount = mergedPayments.length;
      const lastOrderDate = s.purchaseOrders[0]?.orderDate || s.purchaseOrders[0]?.createdAt || null;
      const lastPayment = mergedPayments.find((p) => p.amount > 0) || null;

      return {
        ...s,
        payments: mergedPayments,
        totalPurchases,
        totalPayments,
        returnsTotal,
        openingBalance,
        balance,
        ordersCount,
        paymentsCount,
        lastOrderDate,
        lastPaymentDate: lastPayment ? lastPayment.paymentDate : null,
        lastPaymentAmount: lastPayment ? lastPayment.amount : 0,
      };
    }).sort((a, b) => (b.balance || 0) - (a.balance || 0));

    // The order the reader asked for, applied to the whole filtered set before
    // the page window. The default stays what the screen has always shown: the
    // largest balance due first.
    const sort = resolveSort(params, SUPPLIER_SORT_FIELDS, { field: "balance", dir: "desc" });
    const sorted = [...enriched].sort((a, b) => {
      const dir = sort.dir === "asc" ? 1 : -1;
      const field = sort.field as "name" | "balance" | "ordersCount";
      if (field === "name") return a.name.localeCompare(b.name, "ar") * dir;
      const left = field === "ordersCount" ? (a.ordersCount || 0) : (a.balance || 0);
      const right = field === "ordersCount" ? (b.ordersCount || 0) : (b.balance || 0);
      return (left - right) * dir;
    });

    // The cards above the table describe every supplier that matches the
    // filter, not just the rows on this page.
    const stats = {
      total: enriched.length,
      active: enriched.filter((s) => s.isActive).length,
      companiesCount: new Set(enriched.filter((s) => s.companyId).map((s) => s.companyId)).size,
      totalBalance: enriched.reduce((sum, s) => sum + (s.balance || 0), 0),
    };
    // No page parameter keeps the old array shape: the treasury screens and the
    // quick-add dialogs read this endpoint as a plain list of suppliers.
    if (!pageParam) return NextResponse.json(sorted);
    const skip = (page - 1) * pageSize;
    return NextResponse.json({
      items: sorted.slice(skip, skip + pageSize),
      total: enriched.length,
      stats,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil(sorted.length / pageSize)),
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("suppliers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    // One phone rule for the whole app: an Egyptian mobile, stored locally.
    const phoneCheck = checkEgyptPhone(body.phone);
    if (!phoneCheck.ok) {
      return NextResponse.json(
        { error: phoneCheck.error, code: "INVALID_PHONE", fieldErrors: { phone: phoneCheck.error } },
        { status: 400 },
      );
    }
    if (typeof body.email === "string" && body.email.trim() && !isValidEmail(body.email)) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.", code: "INVALID_EMAIL", fieldErrors: { email: "بريد إلكتروني غير صالح" } },
        { status: 400 },
      );
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const companyId = typeof body.companyId === "string" ? body.companyId.trim() : "";

    if (!name || !companyId) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The company has to be one the actor may work in. Without this a company
    // manager could create a supplier inside another company by sending its id.
    if (!canViewCompanyReport(actor, companyId)) {
      return NextResponse.json({ error: "مش ممكن تضيف مورد لشركة مش تابعة لك", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 400 });
    }

    const supplier = await prisma.supplier.create({
      data: {
        name,
        companyId,
        contactName: typeof body.contactName === "string" ? body.contactName.trim() : null,
        phone: phoneCheck.value || null,
        email: typeof body.email === "string" ? body.email.trim() : null,
        address: typeof body.address === "string" ? body.address.trim() : null,
        taxNumber: typeof body.taxNumber === "string" ? body.taxNumber.trim() : null,
      },
      include: {
        company: true,
      },
    });
    return NextResponse.json(supplier, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
