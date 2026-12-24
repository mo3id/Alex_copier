/**
 * The operations a new person needs on their first day. 216 explanations answer
 * every question and none of them says where to start, so the page opens with the
 * handful of things the office does every day: one click narrows the list to that
 * operation instead of leaving the reader to search a reference.
 */
export const START_HERE: Record<"ar" | "en", { title: string; hint: string; tasks: { label: string; ids: string[] }[] }> = {
  ar: {
    title: "ابدأ من هنا",
    hint: "أكتر العمليات اللي بتتعمل كل يوم. اضغط على العملية، وهتشوف شرحها لوحده.",
    tasks: [
      { label: "فاتورة بيع", ids: ["regular-sale"] },
      { label: "مرتجع مبيعات", ids: ["returns"] },
      { label: "استلام نقدية من عميل", ids: ["treasury-receipt"] },
      { label: "صرف نقدية", ids: ["treasury-payment"] },
      { label: "مصروف", ids: ["expenses"] },
      { label: "تسوية نقدية", ids: ["settlements"] },
      { label: "كشف حساب عميل", ids: ["customer-payments"] },
      { label: "جرد وتعديل مخزون", ids: ["stock-adjustments"] },
    ],
  },
  en: {
    title: "Start here",
    hint: "The operations the office runs every day. Pick one to see just that explanation.",
    tasks: [
      { label: "Sales invoice", ids: ["regular-sale"] },
      { label: "Sales return", ids: ["returns"] },
      { label: "Collect from a customer", ids: ["treasury-receipt"] },
      { label: "Pay cash out", ids: ["treasury-payment"] },
      { label: "Expense", ids: ["expenses"] },
      { label: "Cash settlement", ids: ["settlements"] },
      { label: "Customer statement", ids: ["customer-payments"] },
      { label: "Stock count", ids: ["stock-adjustments"] },
    ],
  },
};
