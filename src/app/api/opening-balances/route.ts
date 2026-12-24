import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * Opening balances, in one action.
 *
 * A company that starts mid-life has debts, stock and cash already. This posts
 * them as one dated entry: customers' balances and stock and cash on the debit
 * side, suppliers' balances on the credit side, and whatever is left over goes
 * to «أرصدة افتتاحية» (3900) so the entry balances and the balance sheet tells
 * the truth from day one.
 *
 * GET reports what the cards and the shelves say today, so the screen can show
 * the accountant the numbers before he confirms. POST writes it. Nothing here
 * is automatic: it never runs on its own, and a company that has already been
 * posted is refused rather than doubled.
 */
export const OPENING_REF = "OPENING_BALANCE";
export const OPENING_REVERSAL_REF = "OPENING_BALANCE_REVERSAL";

export /**
 * Set what a treasury opened with — and never overwrite money it already holds.
 *
 * Writing `currentBalance = amount` made this screen a way to erase a treasury:
 * entering opening balances on a box holding 1,005,676 set it to the figure
 * typed here, with no voucher, no journal entry and no warning, while every
 * voucher and ledger line for that box stayed exactly as it was. The opening
 * balance belongs before the first movement: a box that already has posted
 * vouchers is refused with a message that names the way to correct it, and a box
 * that has none gets the opening figure as its balance because nothing else has
 * moved it.
 */
async function setOpeningCash(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  treasuryId: string,
  amount: number,
): Promise<void> {
  const movements = await tx.treasuryTransaction.count({
    where: { treasuryId, isDeleted: false, status: "POSTED" },
  });
  if (movements > 0) {
    throw new AccountingError(
      `الخزينة دي فيها ${movements} سند مسجّل بالفعل، والرصيد الافتتاحي بيتسجل قبل أول حركة. مفيش تغيير في رصيدها من شاشة الأرصدة الافتتاحية — صحّح الفرق بسند استلام أو صرف، أو بسند عكسي للسند الغلط.`,
      "TREASURY_HAS_MOVEMENTS",
      409,
    );
  }
  await tx.treasury.update({
    where: { id: treasuryId },
    data: { openingBalance: amount, currentBalance: amount },
  });
}

export async function GET(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId") ?? "";
  if (!companyId) return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
  }

  const [
    customers,
    customerRows,
    suppliers,
    supplierLedgers,
    stock,
    treasuries,
    postedEntries,
    reversalEntries,
    products,
    warehouses,
    existingEntries,
    movedProducts,
  ] = await Promise.all([
    prisma.customerLedger.findMany({ where: { companyId }, select: { customerId: true, balance: true } }),
    // Opening balances are entered per customer, not as one total: a total
    // leaves every customer card at zero, so the customer ledger can never
    // equal account 1100 — which is the whole point of the screen.
    // Every customer of the company, with what his card says and what his
    // ledger row says. A go-live company types his balance here even though
    // both are still zero, so filtering on a debt would leave him no rows.
    // كل عملاء الشركة، مش اللي عليهم مديونية بس: الأرصدة الافتتاحية بتتكتب من
    // الدفتر الورقي وقت الترحيل، فعميل رصيده صفر في السيستم لسه محتاج سطر
    // يكتب فيه رقمه. الكروت المشتركة (بلا شركة) بتظهر كمان، والرصيد اللي
    // بيتسجل بيتحط على دفتر الشركة المختارة.
    prisma.customer.findMany({
      where: { isActive: true, OR: [{ companyId }, { companyId: null }] },
      select: { id: true, name: true, code: true, remainingDebt: true },
      orderBy: [{ name: "asc" }],
      take: 5000,
    }),
    prisma.supplier.findMany({
      where: { isActive: true, companyId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 5000,
    }),
    prisma.supplierLedger.findMany({ where: { companyId }, select: { supplierId: true, balance: true } }),
    prisma.warehouseInventory.findMany({
      where: { warehouse: { companyId } },
      select: { quantity: true, warehouseId: true, productId: true, product: { select: { purchasePrice: true } } },
    }),
    prisma.treasury.findMany({ where: { companyId }, select: { id: true, name: true, currentBalance: true } }),
    prisma.journalEntry.findMany({
      where: { companyId, referenceType: OPENING_REF },
      select: { id: true },
    }),
    prisma.journalEntry.findMany({
      where: { companyId, referenceType: OPENING_REVERSAL_REF },
      select: { referenceId: true },
    }),
    prisma.product.findMany({
      where: { companyId },
      select: { id: true, name: true, sku: true, purchasePrice: true },
      orderBy: { name: "asc" },
    }),
    prisma.warehouse.findMany({
      where: { companyId },
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    }),
    // A company that already trades is not opening its books for the first
    // time, so the screen has to say out loud that posting here adds to figures
    // that are already on the books.
    prisma.journalEntry.count({ where: { companyId } }),
    // Which products already moved in this company. Their quantity on the shelf
    // is the result of purchases and sales, not an opening balance, so the
    // screen must not offer it again: accepting the suggestion doubled the
    // stock of every company that was already trading.
    // Which products already have a real movement. An OPENING_IN movement is
    // not one: it is the units of an opening balance waiting for the entry, and
    // treating it as movement left a product entered from the stock screen (or
    // from the product import) valued on the shelf and missing from the books —
    // the screen skipped it and nothing ever posted its value.
    prisma.stockMovement.findMany({
      where: { warehouse: { companyId }, movementType: { not: "OPENING_IN" } },
      select: { productId: true },
      distinct: ["productId"],
    }),
  ]);

  // An entry that has been reversed is history: the screen opens again so the
  // manager can post the corrected numbers.
  const reversedOpeningIds = new Set(reversalEntries.map((entry) => entry.referenceId ?? ""));
  const liveOpeningIds = postedEntries
    .filter((entry) => !reversedOpeningIds.has(entry.id))
    .map((entry) => entry.id);
  const posted = liveOpeningIds.length;

  // What each line was posted with, and what corrections did to it afterwards.
  // A correction is its own entry, so the original figure never changes: the
  // screen needs both numbers to show the accountant «الأصلي · التصحيحات ·
  // الحالي» instead of a figure that quietly moved.
  const openingLines = await prisma.openingBalanceLine.findMany({
    where: { companyId },
    select: { entryId: true, kind: true, refId: true, amount: true },
  });
  const liveOpeningIdSet = new Set(liveOpeningIds);
  const corrections: Record<string, { original: number; adjusted: number }> = {};
  for (const line of openingLines) {
    const key = `${line.kind}:${line.refId}`;
    const bucket = corrections[key] ?? { original: 0, adjusted: 0 };
    if (liveOpeningIdSet.has(line.entryId)) bucket.original = Math.round((bucket.original + Number(line.amount ?? 0)) * 100) / 100;
    else bucket.adjusted = Math.round((bucket.adjusted + Number(line.amount ?? 0)) * 100) / 100;
    corrections[key] = bucket;
  }

  const supplierLedgerBySupplier = new Map<string, number>();
  for (const row of supplierLedgers) supplierLedgerBySupplier.set(row.supplierId, Number(row.balance ?? 0));

  const ledgerByCustomer = new Map<string, number>();
  for (const row of customers) ledgerByCustomer.set(row.customerId, Number(row.balance ?? 0));

  // A customer can sit on a company's ledger while his card belongs to no
  // company at all: the ledger row is what binds him to the books, so the
  // screen follows the ledger as well as the card.
  const knownCustomerIds = new Set(customerRows.map((row) => row.id));
  const ledgerOnlyIds = [...ledgerByCustomer.keys()].filter((id) => !knownCustomerIds.has(id));
  const ledgerOnlyCustomers = ledgerOnlyIds.length
    ? await prisma.customer.findMany({
        where: { id: { in: ledgerOnlyIds }, isActive: true },
        select: { id: true, name: true, remainingDebt: true },
      })
    : [];
  const openingCustomers = [...customerRows, ...ledgerOnlyCustomers].sort(
    (a, b) => (ledgerByCustomer.get(b.id) ?? 0) - (ledgerByCustomer.get(a.id) ?? 0),
  );

  // A product that has only ever been brought in as opening stock still
  // belongs here: its units are on the shelf and its value is not in the
  // ledger. Anything that really moved (a sale, a purchase, an adjustment, a
  // transfer) is left out, so the same value is never posted twice.
  const movedProductIds = new Set(movedProducts.map((row) => row.productId));
  const openingStock = stock.filter(
    (row) => Number(row.quantity) > 0 && !movedProductIds.has(row.productId),
  );

  const stockValue = openingStock.reduce(
    (sum, row) => sum + Number(row.product?.purchasePrice ?? 0) * Number(row.quantity ?? 0),
    0,
  );

  // The codes the entry will actually use, read from the company's own chart:
  // the confirmation used to name 1200 and 3900 no matter what the plan posted,
  // so an accountant approving 1100/2001 was told about two other accounts.
  // A chart that cannot be read must not stop the screen from loading: the
  // dialog falls back to the plain code, and the posting itself still refuses
  // with the missing account named.
  const accounts = await (async () => {
    try {
      const [receivableId, inventoryId, cashId, payableId] = await Promise.all([
        resolveAccountId(prisma as never, companyId, "CUSTOMER_RECEIVABLE").catch(() => null),
        resolveAccountId(prisma as never, companyId, "INVENTORY").catch(() => null),
        resolveAccountId(prisma as never, companyId, "CASH").catch(() => null),
        resolveAccountId(prisma as never, companyId, "SUPPLIER_PAYABLE").catch(() => null),
      ]);
      const equityRow = await prisma.account.findFirst({
        where: { companyId, code: "3900" },
        select: { id: true, code: true, name: true },
      });
      const accountRows = await prisma.account.findMany({
        where: {
          companyId,
          id: { in: [receivableId, inventoryId, cashId, payableId].filter((id): id is string => Boolean(id)) },
        },
        select: { id: true, code: true, name: true },
      });
      const accountById = new Map(accountRows.map((row) => [row.id, row]));
      const accountOf = (id: string | null) => {
        const row = id ? accountById.get(id) : undefined;
        return row ? { code: row.code, name: row.name } : null;
      };
      return {
        receivable: accountOf(receivableId),
        inventory: accountOf(inventoryId),
        cash: accountOf(cashId),
        payable: accountOf(payableId),
        equity: equityRow ? { code: equityRow.code, name: equityRow.name } : null,
      };
    } catch {
      return null;
    }
  })();

  return NextResponse.json({
    companyId,
    accounts,
    alreadyPosted: posted > 0,
    // A correction corrects a posting that exists, so the screen only offers it
    // once there is a live opening entry to correct.
    canCorrect: posted > 0,
    corrections,
    suggested: {
      customersTotal: Math.round(customers.reduce((s, c) => s + Number(c.balance ?? 0), 0) * 100) / 100,
      suppliersCount: suppliers.length,
      suppliers: suppliers.map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        ledger: Math.round(Number(supplierLedgerBySupplier.get(supplier.id) ?? 0) * 100) / 100,
      })),
      stockValue: Math.round(stockValue * 100) / 100,
      treasuries: treasuries.map((t) => ({ id: t.id, name: t.name, balance: t.currentBalance })),
      customers: openingCustomers.map((customer) => ({
        id: customer.id,
        name: customer.name,
        balance: Math.round(Number(customer.remainingDebt ?? 0) * 100) / 100,
        ledger: Math.round(Number(ledgerByCustomer.get(customer.id) ?? 0) * 100) / 100,
      })),
      customersShown: openingCustomers.length,
    },
    // The shelves the books open with: a company that starts mid-life has stock
    // before it has a single purchase invoice, so the screen lets the accountant
    // type the quantities instead of asking him to invent a purchase.
    products: products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, purchasePrice: p.purchasePrice })),
    warehouses: warehouses.map((w) => ({ id: w.id, name: w.name })),
    // What is on the shelf as opening stock and still has no value in the
    // books. Before the opening entry is posted this is what the form offers;
    // after it is posted the screen says so out loud instead of leaving the
    // units quietly unposted.
    unpostedStock: {
      count: openingStock.length,
      value: Math.round(stockValue * 100) / 100,
      items: openingStock.map((row) => ({
        productId: row.productId,
        productName:
          products.find((product) => product.id === row.productId)?.name ?? row.productId,
        warehouseId: row.warehouseId,
        quantity: Number(row.quantity ?? 0),
        unitCost: Number(row.product?.purchasePrice ?? 0),
        value: Math.round(Number(row.product?.purchasePrice ?? 0) * Number(row.quantity ?? 0) * 100) / 100,
      })),
    },
    stockItems: openingStock.map((row) => ({
      warehouseId: row.warehouseId,
      productId: row.productId,
      quantity: Number(row.quantity),
    })),
    existingEntries,
  });
}

export async function POST(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) return authFailure(await requireAuth());
    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId : "";
    if (!companyId) return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (body?.dryRun === true) return NextResponse.json({ dryRun: true, plan: body });

    const date = body?.date ? new Date(String(body.date)) : new Date();
    if (Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: "تاريخ الأرصدة الافتتاحية غير صالح.", code: "INVALID_DATE" }, { status: 400 });
    }

    const rawCustomerLines: Array<{ customerId: string; amount: number }> = [];
    if (Array.isArray(body?.customerLines)) {
      for (const line of body.customerLines) {
        const customerId = typeof line?.customerId === "string" ? line.customerId : "";
        const amount = Math.round(Number(line?.amount ?? 0) * 100) / 100;
        if (!customerId || !Number.isFinite(amount)) {
          return NextResponse.json(
            { error: "سطر عميل غير صالح: اختر العميل واكتب مبلغًا صحيحًا.", code: "INVALID_CUSTOMER_LINE" },
            { status: 400 },
          );
        }
        if (amount === 0) continue;
        if (rawCustomerLines.some((existing) => existing.customerId === customerId)) {
          return NextResponse.json(
            { error: "العميل مكرر في الأرصدة الافتتاحية. سطر واحد لكل عميل.", code: "DUPLICATE_CUSTOMER_LINE" },
            { status: 400 },
          );
        }
        rawCustomerLines.push({ customerId, amount });
      }
    }
    const customersTotal = rawCustomerLines.length
      ? Math.round(rawCustomerLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : Math.round(Number(body?.customersTotal ?? 0) * 100) / 100;
    const rawSupplierLines: Array<{ supplierId: string; amount: number }> = [];
    if (Array.isArray(body?.supplierLines)) {
      for (const line of body.supplierLines) {
        const supplierId = typeof line?.supplierId === "string" ? line.supplierId : "";
        const amount = Math.round(Number(line?.amount ?? 0) * 100) / 100;
        if (!supplierId || !Number.isFinite(amount)) {
          return NextResponse.json(
            { error: "سطر مورد غير صالح: اختر المورد واكتب مبلغًا صحيحًا.", code: "INVALID_SUPPLIER_LINE" },
            { status: 400 },
          );
        }
        if (amount === 0) continue;
        if (rawSupplierLines.some((existing) => existing.supplierId === supplierId)) {
          return NextResponse.json(
            { error: "المورد مكرر في الأرصدة الافتتاحية. سطر واحد لكل مورد.", code: "DUPLICATE_SUPPLIER_LINE" },
            { status: 400 },
          );
        }
        rawSupplierLines.push({ supplierId, amount });
      }
    }
    const suppliersTotal = rawSupplierLines.length
      ? Math.round(rawSupplierLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : Math.round(Number(body?.suppliersTotal ?? 0) * 100) / 100;
    // Cash is entered per treasury. The entry posts one line per till against
    // the same cash account, so an overdrawn treasury stays visible instead of
    // being netted into a single total the accountant never sees.
    const rawCashLines: Array<{ treasuryId: string; amount: number }> = [];
    if (Array.isArray(body?.cashLines)) {
      for (const line of body.cashLines) {
        const treasuryId = typeof line?.treasuryId === "string" ? line.treasuryId : "";
        const amount = Number(line?.amount ?? 0);
        if (!treasuryId || !Number.isFinite(amount)) {
          return NextResponse.json(
            { error: "سطر نقدية غير صالح: اختر الخزينة واكتب مبلغًا صحيحًا.", code: "INVALID_CASH_LINE" },
            { status: 400 },
          );
        }
        if (rawCashLines.some((existing) => existing.treasuryId === treasuryId)) {
          return NextResponse.json(
            { error: "الخزينة مكررة في أرصدة النقدية. سطر واحد لكل خزينة.", code: "DUPLICATE_CASH_LINE" },
            { status: 400 },
          );
        }
        rawCashLines.push({ treasuryId, amount: Math.round(amount * 100) / 100 });
      }
    }
    const cashTotal = rawCashLines.length
      ? Math.round(rawCashLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : Math.round(Number(body?.cashTotal ?? 0) * 100) / 100;

    // The opening stock is entered as quantities, not as a value: the entry then
    // carries the same number the shelves will show (quantity × purchase price),
    // so Dr 1200 can never disagree with the stock report.
    const hasExplicitStockItems = Array.isArray(body?.stockItems);
    const rawStockItems: Array<{ productId: string; warehouseId: string; quantity: number }> = [];
    if (hasExplicitStockItems) {
      const seen = new Set<string>();
      for (const item of body.stockItems) {
        const productId = typeof item?.productId === "string" ? item.productId : "";
        const warehouseId = typeof item?.warehouseId === "string" ? item.warehouseId : "";
        const quantity = Number(item?.quantity);
        if (!productId || !warehouseId || !Number.isInteger(quantity) || quantity <= 0) {
          return NextResponse.json(
            { error: "صف المخزون الافتتاحي غير صالح: اختر الصنف والمخزن، والكمية لازم تكون عدد صحيح أكبر من صفر.", code: "INVALID_STOCK_ITEM" },
            { status: 400 },
          );
        }
        const key = `${warehouseId}:${productId}`;
        if (seen.has(key)) {
          return NextResponse.json(
            { error: "الصنف متكرر على نفس المخزن في المخزون الافتتاحي. اجمع الكمية في صف واحد.", code: "DUPLICATE_STOCK_ITEM" },
            { status: 400 },
          );
        }
        seen.add(key);
        rawStockItems.push({ productId, warehouseId, quantity });
      }
    }

    let stockValue: number;
    if (rawStockItems.length) {
      const [items, stockProducts] = await Promise.all([
        Promise.resolve(rawStockItems),
        prisma.product.findMany({
          where: { id: { in: rawStockItems.map((i) => i.productId) }, companyId },
          select: { id: true, purchasePrice: true },
        }),
      ]);
      const [warehouseRows] = await Promise.all([
        prisma.warehouse.findMany({ where: { id: { in: items.map((i) => i.warehouseId) }, companyId }, select: { id: true } }),
      ]);
      if (stockProducts.length !== new Set(items.map((i) => i.productId)).size) {
        return NextResponse.json({ error: "في صنف مش تابع للشركة دي.", code: "STOCK_PRODUCT_NOT_IN_COMPANY" }, { status: 400 });
      }
      if (warehouseRows.length !== new Set(items.map((i) => i.warehouseId)).size) {
        return NextResponse.json({ error: "في مخزن مش تابع للشركة دي.", code: "STOCK_WAREHOUSE_NOT_IN_COMPANY" }, { status: 400 });
      }
      const priceById = new Map(stockProducts.map((p) => [p.id, Number(p.purchasePrice ?? 0)]));
      const value = items.reduce((sum, item) => sum + (priceById.get(item.productId) ?? 0) * item.quantity, 0);
      stockValue = Math.round(value * 100) / 100;
    } else if (hasExplicitStockItems) {
      // The current screen sends [] when the accountant explicitly clears all
      // stock rows. Respect that choice instead of silently re-adding the
      // company's current inventory as opening stock.
      stockValue = 0;
    } else {
      stockValue = Math.round(Number(body?.stockValue ?? 0) * 100) / 100;
    }

    if (![customersTotal, suppliersTotal, stockValue, cashTotal].some((v) => Math.abs(v) > 0.005)) {
      return NextResponse.json({ error: "مفيش أرصدة افتتاحية تتسجل — كل الأرقام صفر.", code: "EMPTY_OPENING" }, { status: 400 });
    }

    if (rawSupplierLines.length) {
      const ownedSuppliers = await prisma.supplier.findMany({
        where: { id: { in: rawSupplierLines.map((line) => line.supplierId) }, companyId },
        select: { id: true },
      });
      if (ownedSuppliers.length !== rawSupplierLines.length) {
        return NextResponse.json(
          { error: "في مورد مش تابع للشركة دي.", code: "SUPPLIER_NOT_IN_COMPANY" },
          { status: 400 },
        );
      }
    }

    if (rawCustomerLines.length) {
      const ownedCustomers = await prisma.customer.findMany({
        where: { id: { in: rawCustomerLines.map((line) => line.customerId) }, companyId },
        select: { id: true },
      });
      if (ownedCustomers.length !== rawCustomerLines.length) {
        return NextResponse.json(
          { error: "في عميل مش تابع للشركة دي.", code: "CUSTOMER_NOT_IN_COMPANY" },
          { status: 400 },
        );
      }
    }

    if (rawCashLines.length) {
      const owned = await prisma.treasury.findMany({
        where: { id: { in: rawCashLines.map((line) => line.treasuryId) }, companyId },
        select: { id: true },
      });
      if (owned.length !== rawCashLines.length) {
        return NextResponse.json(
          { error: "في خزينة مش تابعة للشركة دي.", code: "CASH_TREASURY_NOT_IN_COMPANY" },
          { status: 400 },
        );
      }
    }

    const result = await auditTransaction(async (tx) => {
      // A reversed posting is history, not a live one: the company can post
      // again after its entry has been reversed, and only then.
      const [postedEntries, reversedEntries] = await Promise.all([
        tx.journalEntry.findMany({ where: { companyId, referenceType: OPENING_REF }, select: { id: true } }),
        tx.journalEntry.findMany({
          where: { companyId, referenceType: OPENING_REVERSAL_REF },
          select: { referenceId: true },
        }),
      ]);
      const reversedIds = new Set(reversedEntries.map((entry) => entry.referenceId ?? ""));
      const existing = postedEntries.filter((entry) => !reversedIds.has(entry.id)).length;
      if (existing > 0) {
        throw new AccountingError(
          "الشركة دي اتسجلت لها أرصدة افتتاحية قبل كده. لو محتاج تعديل، اعكس القيد القديم أولاً.",
          "OPENING_ALREADY_POSTED",
          409,
        );
      }

      const [receivable, inventory, cash, payable, equity] = await Promise.all([
        resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE"),
        resolveAccountId(tx, companyId, "INVENTORY"),
        resolveAccountId(tx, companyId, "CASH"),
        resolveAccountId(tx, companyId, "SUPPLIER_PAYABLE"),
        tx.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true } }),
      ]);
      if (!equity) {
        throw new AccountingError(
          "مش هنقدر نسجل الأرصدة الافتتاحية لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل الشركة. ضيفه وبعدها كرر.",
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }

      // Each figure goes on the side its sign asks for. A treasury can be
      // overdrawn on the day the books open, and dropping that from the entry
      // would post something different from the screen the accountant approved.
      const side = (accountId: string, value: number, naturalDebit: boolean) => {
        if (Math.abs(value) < 0.005) return [];
        const debit = naturalDebit ? value > 0 : value < 0;
        return [{ accountId, debit: debit ? Math.abs(value) : 0, credit: debit ? 0 : Math.abs(value) }];
      };
      const lines = [
        ...side(receivable, customersTotal, true),
        ...side(inventory, stockValue, true),
        ...(rawCashLines.length
          ? rawCashLines.flatMap((line) => side(cash, line.amount, true))
          : side(cash, cashTotal, true)),
        ...side(payable, suppliersTotal, false),
      ];
      const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
      const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
      const difference = Math.round((debit - credit) * 100) / 100;
      // Whatever is left over is the opening equity — that is what makes the
      // entry balance and the balance sheet honest.
      lines.push(
        difference >= 0
          ? { accountId: equity.id, debit: 0, credit: Math.abs(difference) }
          : { accountId: equity.id, debit: Math.abs(difference), credit: 0 },
      );

      const entryId = await postJournalEntry(tx, {
        companyId,
        date,
        description: "أرصدة افتتاحية",
        referenceType: OPENING_REF,
        referenceId: companyId,
        lines,
      });

      // Each customer's opening balance lands on his own card and his ledger
      // row, so the customer screen, the statement and the dashboard all read
      // the same debt the entry put on 1100.
      for (const line of rawCustomerLines) {
        await tx.customer.update({
          where: { id: line.customerId },
          data: {
            totalDebt: { increment: line.amount },
            remainingDebt: { increment: line.amount },
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: line.customerId, companyId } },
          create: { customerId: line.customerId, companyId, balance: line.amount },
          update: { balance: { increment: line.amount } },
        });
      }

      // The supplier has no balance on his card, so his ledger row is the only
      // place 2001 can be read supplier by supplier.
      for (const line of rawSupplierLines) {
        await tx.supplierLedger.upsert({
          where: { supplierId_companyId: { supplierId: line.supplierId, companyId } },
          create: { supplierId: line.supplierId, companyId, balance: -line.amount },
          update: { balance: { increment: -line.amount } },
        });
      }

      // The cash the books open with becomes the treasury itself. Without this
      // the entry debits 1001 while every treasury still reads zero, so
      // "1001 = sum of the treasuries" could never hold on a fresh company —
      // the screen would be posting a number the treasury page denies.
      if (rawCashLines.length) {
        for (const line of rawCashLines) {
          await setOpeningCash(tx, line.treasuryId, line.amount);
        }
      } else if (Math.abs(cashTotal) > 0.005) {
        // No treasury was named: put the total on the company's default till so
        // the balance exists somewhere instead of only in the journal.
        const fallback = await tx.treasury.findFirst({
          where: { companyId, isActive: true },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: { id: true },
        });
        if (!fallback) {
          throw new AccountingError(
            "في نقدية افتتاحية بلا خزينة. اعمل خزينة للشركة أو سجّل المبلغ لكل خزينة.",
            "CASH_TREASURY_REQUIRED",
            409,
          );
        }
        await setOpeningCash(tx, fallback.id, cashTotal);
      }

      // The stock the books open with becomes the shelf itself: the row is
      // created when the company has never held the product, and its quantity is
      // set to the opening quantity. This is the one place allowed to do that —
      // /api/inventory still refuses to invent stock out of nothing, because a
      // purchase, a sale and an adjustment must all start from a real document.
      // Every row also gets its OPENING_IN movement so the product card and the
      // movement history start from the same number.
      if (rawStockItems.length) {
        for (const item of rawStockItems) {
          await tx.warehouseInventory.upsert({
            where: { warehouseId_productId: { warehouseId: item.warehouseId, productId: item.productId } },
            create: { warehouseId: item.warehouseId, productId: item.productId, quantity: item.quantity },
            update: { quantity: item.quantity },
          });
        }
      }
      const stockRows = rawStockItems.length
        ? rawStockItems
        : hasExplicitStockItems
          ? []
          : await tx.warehouseInventory.findMany({
            where: { warehouse: { companyId } },
            select: { warehouseId: true, productId: true, quantity: true },
          });
      const openingMovements = stockRows.filter((row) => Number(row.quantity) > 0);
      if (openingMovements.length) {
        await tx.stockMovement.createMany({
          data: openingMovements.map((row) => ({
            warehouseId: row.warehouseId,
            productId: row.productId,
            quantity: Number(row.quantity),
            movementType: "OPENING_IN" as const,
            referenceId: companyId,
            notes: "رصيد افتتاحي",
          })),
        });
      }

      // What this posting wrote, line by line, so a reversal can put every
      // customer, supplier, till and shelf back exactly where it found it.
      const linesToStore = [
        ...rawCustomerLines.map((line) => ({
          companyId,
          entryId,
          kind: "CUSTOMER",
          refId: line.customerId,
          amount: line.amount,
        })),
        ...rawSupplierLines.map((line) => ({
          companyId,
          entryId,
          kind: "SUPPLIER",
          refId: line.supplierId,
          amount: line.amount,
        })),
        ...rawCashLines.map((line) => ({
          companyId,
          entryId,
          kind: "TREASURY",
          refId: line.treasuryId,
          amount: line.amount,
        })),
        ...openingMovements.map((row) => ({
          companyId,
          entryId,
          kind: "STOCK",
          refId: row.productId,
          secondRefId: row.warehouseId,
          quantity: Number(row.quantity),
        })),
      ];
      if (linesToStore.length) {
        await tx.openingBalanceLine.createMany({ data: linesToStore });
      }

      return { entryId, difference, openingMovements: openingMovements.length };
    }, { timeout: 30_000, maxWait: 15_000 });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("[opening-balances] POST failed:", error);
    return NextResponse.json({ error: "تعذر تسجيل الأرصدة الافتتاحية. لم يتسجل شيء.", code: "OPENING_FAILED" }, { status: 500 });
  }
}

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
