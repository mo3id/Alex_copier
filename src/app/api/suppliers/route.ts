import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { companyScopeFilter, canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("suppliers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const requestedCompanyId = request ? new URL(request.url).searchParams.get("companyId") : null;
    const scopedCompanyId = companyScopeFilter(user as CompanyScopedActor, requestedCompanyId);
    const suppliers = await prisma.supplier.findMany({
      ...(scopedCompanyId ? { where: { companyId: scopedCompanyId } } : {}),
      include: {
        company: true,
        purchaseOrders: {
          where: { status: { notIn: ["DRAFT", "CANCELLED"] } },
          select: { id: true, supplierId: true, companyId: true, total: true, orderDate: true, createdAt: true, notes: true, status: true },
          orderBy: { orderDate: "desc" },
        },
        returns: {
          where: { status: { in: ["APPROVED", "COMPLETED"] } },
          select: { id: true, supplierId: true, purchaseOrderId: true, total: true, createdAt: true, status: true, product: { select: { name: true } } },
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
      const balance = totalPurchases - totalPayments;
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
        balance,
        ordersCount,
        paymentsCount,
        lastOrderDate,
        lastPaymentDate: lastPayment ? lastPayment.paymentDate : null,
        lastPaymentAmount: lastPayment ? lastPayment.amount : 0,
      };
    }).sort((a, b) => (b.balance || 0) - (a.balance || 0));

    return NextResponse.json(enriched);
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
        phone: typeof body.phone === "string" ? body.phone.trim() : null,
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
