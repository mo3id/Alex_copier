import { formatNumberAr } from "@/lib/format-number";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

export type SalesImpactSnapshot = {
  customerName: string;
  customerDebt: number;
  stock: Map<string, { name: string; quantity: number }>;
  /**
   * The company's boxes. A cash sale moves one of them, and a preview that left
   * the money out described an invoice that changed the shelf and the debt but
   * not the cash it took.
   */
  treasuries: Map<string, { name: string; balance: number }>;
};

export function buildSalesImpact(
  result: {
    order: { invoiceNumber?: string | null; total?: number | null; paidAmount?: number | null } | null;
    before: SalesImpactSnapshot;
    after: SalesImpactSnapshot;
  },
  items: { productId: string; quantity: number }[],
): ImpactPreview {
  const round = (value: number) => Math.round(Number(value ?? 0) * 100) / 100;
  const order = result.order ?? {};
  const effects: ImpactPreview["effects"] = [];
  if (result.before.customerName) {
    effects.push({
      label: `مديونية العميل ${result.before.customerName}`,
      before: round(result.before.customerDebt),
      after: round(result.after.customerDebt),
    });
  }
  // Every product the invoice touches, in either snapshot: the lines it sells
  // come off the shelf, and the trade-in devices go on it. Reading only the
  // "before" map hid the device that came in.
  const touched = new Set([...result.before.stock.keys(), ...result.after.stock.keys()]);
  for (const productId of touched) {
    const beforeRow = result.before.stock.get(productId);
    const afterRow = result.after.stock.get(productId);
    const name = (beforeRow ?? afterRow)?.name ?? "";
    effects.push({
      label: `مخزون ${name}`,
      before: round(beforeRow?.quantity ?? 0),
      after: round(afterRow?.quantity ?? 0),
    });
  }
  // The cash the invoice takes, and from which box.
  for (const [treasuryId, beforeBox] of result.before.treasuries) {
    const afterBox = result.after.treasuries.get(treasuryId) ?? beforeBox;
    if (Math.abs(afterBox.balance - beforeBox.balance) < 0.005) continue;
    effects.push({
      label: `الخزينة ${beforeBox.name}`,
      before: round(beforeBox.balance),
      after: round(afterBox.balance),
    });
  }
  const warnings: string[] = [];
  for (const [productId, afterRow] of result.after.stock) {
    if (afterRow.quantity < 0) {
      const line = items.find((item) => item.productId === productId);
      warnings.push(
        `مخزون ${afterRow.name} هيبقى سالب (${formatNumberAr(round(afterRow.quantity))}) بعد بيع ${formatNumberAr(line?.quantity ?? 0)}.`,
      );
    }
  }
  const total = round(Number(order.total ?? 0));
  const paid = round(Number(order.paidAmount ?? 0));
  return {
    kind: "فاتورة بيع",
    reference: order.invoiceNumber ?? null,
    party: result.before.customerName ? { label: "العميل", name: result.before.customerName } : null,
    amounts: [
      { label: "الإجمالي", value: total, emphasis: true },
      { label: "المدفوع", value: paid },
      { label: "المتبقي", value: round(total - paid) },
    ],
    effects,
    journal: null,
    warnings,
  };
}
