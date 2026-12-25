import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import { previewInRollback } from "@/lib/preview";
import { createSimpleReturns } from "@/lib/returns-create";
import { formatNumberAr } from "@/lib/format-number";
import { buildSupplierStatement } from "@/lib/supplier-statement";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What a return will do, before it is recorded.
 *
 * The screen sends the body it would save; this runs the same
 * `createSimpleReturns` the save runs — inside a transaction that is rolled back
 * — and reports what the return will move. A new return is recorded as PENDING:
 * stock, cash and the customer's or supplier's balance move when someone
 * approves it, so each line here says what will change and when.
 */
const money = (value: number | null | undefined) => Math.round(Number(value ?? 0) * 100) / 100;

async function POST__raw(request: Request) {
  const actor = await requireAction("returns", "add");
  if (!actor) return authFailure(await requireAuth());

  const body = (await request.json()) as Record<string, unknown>;
  const denied = crossCompanyResponse(actor, typeof body.companyId === "string" ? body.companyId : null);
  if (denied) return denied;

  const preview = await previewInRollback<ImpactPreview>(async (tx) => {
    const companyId = String(body.companyId ?? "");
    const type = body.type === "PURCHASE_RETURN" ? "PURCHASE_RETURN" : "SALE_RETURN";
    const customerId = typeof body.customerId === "string" ? body.customerId : "";
    const supplierId = typeof body.supplierId === "string" ? body.supplierId : "";
    const items = Array.isArray(body.items) ? body.items : [];
    const productIds = items
      .map((item) => (item as { productId?: unknown }).productId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    const partyBefore =
      type === "SALE_RETURN"
        ? customerId
          ? await tx.customer.findUnique({ where: { id: customerId }, select: { name: true, remainingDebt: true } })
          : null
        : supplierId
          ? await tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, companyId: true } })
          : null;
    const productsBefore = await tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true },
    });
    const mainWarehouse = await tx.warehouse.findFirst({
      where: { companyId, isMain: true },
      select: { id: true, name: true },
    });

    // The save itself, in this transaction: it validates exactly as the route
    // does, and its rows are what the preview describes.
    const saved = await createSimpleReturns(body, actor as never, (run) => run(tx as never));
    const payload = await saved.json().catch(() => null);
    if (!saved.ok || !payload) {
      throw Object.assign(new Error(payload?.error ?? "تعذر تجهيز أثر المرتجع"), {
        code: payload?.code ?? "PREVIEW_REFUSED",
        status: saved.status,
      });
    }
    const rows = (Array.isArray(payload.items) ? payload.items : [payload]) as {
      id: string;
      returnNumber?: string | null;
      productId: string;
      quantity: number;
      total: number;
      warehouseId?: string | null;
    }[];

    // The store the movement really hits is the one on the saved line, not the
    // company's main store: an invoice line can ship from a branch, and the
    // return goes back to the store the line came from. Reading the main store
    // named the wrong warehouse and showed the wrong "before" — an accountant
    // expected the goods in the main stock while they landed in a branch.
    const lineWarehouseIds = Array.from(
      new Set(rows.map((row) => row.warehouseId).filter((id): id is string => typeof id === "string" && id.length > 0)),
    );
    const lineWarehouses = lineWarehouseIds.length
      ? await tx.warehouse.findMany({
          where: { id: { in: lineWarehouseIds } },
          select: { id: true, name: true },
        })
      : [];
    const stockWarehouseIds = Array.from(
      new Set([...lineWarehouseIds, ...(mainWarehouse ? [mainWarehouse.id] : [])]),
    );
    const stockBefore = stockWarehouseIds.length
      ? await tx.warehouseInventory.findMany({
          where: { warehouseId: { in: stockWarehouseIds }, productId: { in: productIds } },
          select: { productId: true, warehouseId: true, quantity: true },
        })
      : [];
    const stockOf = (warehouseId: string | null | undefined, productId: string) =>
      Number(
        stockBefore.find((row) => row.productId === productId && (row.warehouseId ?? null) === (warehouseId ?? null))
          ?.quantity ?? 0,
      );

    // What the company owes the supplier, read the way the supplier screen reads
    // it. The ledger row holds the OPENING balance only — reading it alone gave
    // 0 for a supplier whose invoice had already put him at 150, so the preview
    // promised «0 ← -150» where the truth was «150 ← 0».
    // A reversed voucher and the voucher that reversed it both stay out of the
    // payable, exactly as the supplier statement treats them.
    const liveTreasury = <T extends { id: string; reversedTransactionId: string | null }>(rows: T[]): T[] => {
      const reversedTargets = new Set(rows.map((row) => row.reversedTransactionId).filter((id): id is string => Boolean(id)));
      return rows.filter((row) => !row.reversedTransactionId && !reversedTargets.has(row.id));
    };
    let supplierBefore: number | null = null;
    if (type === "PURCHASE_RETURN" && supplierId) {
      const [orders, approvedReturns, ledgers, payments, treasuryTxs] = await Promise.all([
        tx.purchaseOrder.findMany({
          where: { supplierId },
          select: { id: true, supplierId: true, companyId: true, status: true, total: true, orderDate: true, createdAt: true, paymentMethod: true, paidAmount: true },
        }),
        tx.returnTransaction.findMany({
          where: { supplierId, status: { in: ["APPROVED", "COMPLETED"] } },
          select: { id: true, supplierId: true, purchaseOrderId: true, total: true, status: true, createdAt: true },
        }),
        tx.supplierLedger.findMany({ where: { supplierId }, select: { balance: true } }),
        tx.supplierPayment.findMany({
          where: { supplierId },
          select: { id: true, supplierId: true, companyId: true, purchaseOrderId: true, amount: true, paymentDate: true, paymentMethod: true, docNumber: true, notes: true, createdAt: true },
        }),
        tx.treasuryTransaction.findMany({
          where: { supplierId, partyType: "SUPPLIER", status: "POSTED" },
          select: { id: true, companyId: true, voucherType: true, voucherNumber: true, amount: true, transactionDate: true, description: true, reversedTransactionId: true, createdAt: true },
        }),
      ]);
      const receipts = liveTreasury(treasuryTxs)
        .filter((t) => t.voucherType === "RECEIPT")
        .map((t) => ({
          id: `treasury-${t.id}`,
          supplierId,
          companyId: t.companyId,
          purchaseOrderId: null,
          amount: -t.amount,
          paymentDate: t.transactionDate,
          paymentMethod: "RECEIPT",
          docNumber: t.voucherNumber,
          notes: "",
          createdAt: t.createdAt,
        }));
      const statement = buildSupplierStatement(
        supplierId,
        orders.map((o) => ({ ...o, orderDate: o.orderDate?.toISOString() ?? null, createdAt: o.createdAt.toISOString() })),
        approvedReturns.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        partyBefore?.name ?? undefined,
        [...payments, ...receipts],
        "ar",
        -ledgers.reduce((sum, row) => sum + Number(row.balance || 0), 0),
      );
      supplierBefore = money(statement.balance);
    }

    const total = rows.reduce((sum, row) => sum + Number(row.total ?? 0), 0);
    // Which way the shelf moves depends on the return, and the sign is the whole
    // point of the preview: a sale return brings goods back in, a purchase
    // return sends them out to the supplier. Both used to be drawn as an
    // increase, so a purchase return promised stock it was about to remove.
    const stockSign = type === "PURCHASE_RETURN" ? -1 : 1;
    const effects = rows.map((row) => {
      const product = productsBefore.find((item) => item.id === row.productId);
      const lineWarehouse = lineWarehouses.find((item) => item.id === row.warehouseId) ?? null;
      const store = lineWarehouse ?? mainWarehouse;
      const before = stockOf(store?.id ?? null, row.productId);
      const quantity = Number(row.quantity ?? 0);
      return {
        label: `مخزون ${product?.name ?? ""} في ${store?.name ?? "المستودع الرئيسي"}`,
        before,
        after: before + stockSign * quantity,
        note: type === "PURCHASE_RETURN" ? "بيخرج من المخزن عند اعتماد المرتجع" : "بيرجع للمخزن عند اعتماد المرتجع",
      };
    });
    if (type === "SALE_RETURN" && partyBefore && "remainingDebt" in partyBefore) {
      effects.push({
        label: "رصيد العميل (المديونية)",
        before: money(Number(partyBefore.remainingDebt ?? 0)),
        after: money(Number(partyBefore.remainingDebt ?? 0) - total),
        note: "بيتحرك عند اعتماد المرتجع",
      });
    }
    if (type === "PURCHASE_RETURN" && supplierBefore !== null) {
      // A purchase return relieves what the company owes the supplier, the same
      // way the approval does.
      effects.push({
        label: "رصيد المورد (اللي علينا له)",
        before: supplierBefore,
        after: money(supplierBefore - total),
        note: "بيتحرك عند اعتماد المرتجع",
      });
    }

    const warnings: string[] = [];
    const newQty = rows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
    if (newQty > 0) {
      warnings.push(
        `المرتجع بيتسجل «بانتظار الاعتماد»: المخزون والرصيد مش بيتحركوا غير لما حد يعتمده. لو اترفض، مفيش حاجة بتتغير.`,
      );
    }
    if (type === "SALE_RETURN" && partyBefore && "remainingDebt" in partyBefore) {
      const after = Number(partyBefore.remainingDebt ?? 0) - total;
      if (after < 0) {
        warnings.push(`رصيد العميل بعد الاعتماد هيبقى ${formatNumberAr(money(after))} ج.م — رصيد تحت الحساب.`);
      }
    }

    return {
      kind: type === "SALE_RETURN" ? "مرتجع بيع" : "مرتجع شراء",
      reference: rows[0]?.returnNumber ?? null,
      party: partyBefore?.name
        ? { label: type === "SALE_RETURN" ? "العميل" : "المورد", name: partyBefore.name }
        : null,
      amounts: [
        { label: "إجمالي المرتجع", value: money(total), emphasis: true },
        { label: "عدد الأسطر", value: rows.length, format: "count" as const },
      ],
      effects,
      journal: null,
      warnings,
    } as ImpactPreview;
  });

  return NextResponse.json(preview);
}

export const POST = withApiErrors(POST__raw);
