import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import { previewInRollback } from "@/lib/preview";
import { createSimpleReturns } from "@/lib/returns-create";
import { formatNumberAr } from "@/lib/format-number";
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
          ? await tx.supplier.findUnique({
              where: { id: supplierId },
              // The supplier card has no balance of its own: the running balance
              // lives on the ledger row for this company, and approving a
              // purchase return relieves it. Reading only the name left the
              // preview silent about money that really moves.
              select: { name: true, ledgers: { where: { companyId }, select: { balance: true } } },
            })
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
    if (type === "PURCHASE_RETURN" && partyBefore && "ledgers" in partyBefore) {
      // A purchase return relieves what the company owes the supplier, the same
      // way the approval does.
      const before = money(Number(partyBefore.ledgers?.[0]?.balance ?? 0));
      effects.push({
        label: "رصيد المورد (اللي علينا له)",
        before,
        after: money(before - total),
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
        { label: "عدد الأسطر", value: rows.length },
      ],
      effects,
      journal: null,
      warnings,
    } as ImpactPreview;
  });

  return NextResponse.json(preview);
}

export const POST = withApiErrors(POST__raw);
