import { describe, it, expect } from "vitest";
import { collectionSplitOnDelete } from "@/lib/customer-credit";

/**
 * Deleting an invoice that was collected through the customer's screen
 * ("تسجيل دفعة"). That money is spread over the invoices FIFO and carries no
 * order id, so the delete has to work out this invoice's share and pay it back;
 * the customer's balance must land on zero once the refund and the invoice
 * reversal are both applied.
 */
describe("collectionSplitOnDelete — حذف فاتورة عليها تحصيل", () => {
  it("فاتورة آجلة اتحصّلت بالكامل من شاشة العميل: المبلغ كله يترجّع ورصيد العميل يصفر", () => {
    const split = collectionSplitOnDelete({
      paymentMethod: "CREDIT",
      total: 300,
      paidAmount: 300,
      tradeInTotal: 0,
      linkedCollected: 0,
    });
    expect(split.collectedElsewhere).toBe(300);
    expect(split.unpaidToReverse).toBe(300);
    // The refund adds the share back and the reversal removes it again.
    expect(split.collectedElsewhere - split.unpaidToReverse).toBe(0);
  });

  it("فاتورة نقدية: مفيش حاجة تترجّع من رصيد العميل", () => {
    const split = collectionSplitOnDelete({
      paymentMethod: "CASH",
      total: 300,
      paidAmount: 300,
      tradeInTotal: 0,
      linkedCollected: 0,
    });
    expect(split.collectedElsewhere).toBe(0);
    expect(split.unpaidToReverse).toBe(0);
  });

  it("فاتورة آجلة مدفوعة جزئيًا من الفاتورة نفسها: يترجّع الجزء غير المدفوع بس", () => {
    const split = collectionSplitOnDelete({
      paymentMethod: "CREDIT",
      total: 300,
      paidAmount: 100,
      tradeInTotal: 0,
      linkedCollected: 100,
    });
    expect(split.collectedElsewhere).toBe(0);
    expect(split.unpaidToReverse).toBe(200);
  });

  it("تحصيل مختلط (على الفاتورة + من شاشة العميل): كل جزء بياخد طريقه", () => {
    const split = collectionSplitOnDelete({
      paymentMethod: "CREDIT",
      total: 300,
      paidAmount: 300,
      tradeInTotal: 0,
      linkedCollected: 200,
    });
    expect(split.collectedElsewhere).toBe(100);
    expect(split.unpaidToReverse).toBe(100);
    expect(split.collectedElsewhere - split.unpaidToReverse).toBe(0);
  });

  it("فاتورة فيها استبدال: قيمة الاستبدال مش دين ومش بترجع", () => {
    const split = collectionSplitOnDelete({
      paymentMethod: "CREDIT",
      total: 1000,
      paidAmount: 700,
      tradeInTotal: 300,
      linkedCollected: 0,
    });
    expect(split.collectedElsewhere).toBe(700);
    expect(split.unpaidToReverse).toBe(700);
    expect(split.collectedElsewhere - split.unpaidToReverse).toBe(0);
  });
});
