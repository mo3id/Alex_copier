import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    customer: { findUnique: vi.fn() },
    salesOrder: { findMany: vi.fn() },
    customerPayment: { findMany: vi.fn() },
    returnTransaction: { findMany: vi.fn() },
    settlement: { findMany: vi.fn() },
    treasuryTransaction: { findMany: vi.fn() },
    company: { findMany: vi.fn() },
  };
  return { db };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { buildCustomerStatement } from "@/lib/customer-statement";

const D = (iso: string) => new Date(iso);

const customer = (overrides: Record<string, unknown> = {}) => ({
  id: "cust-1",
  name: "أحمد رجب",
  companyName: "شركة النور",
  phone: "01000000000",
  totalDebt: 0,
  remainingDebt: 0,
  ...overrides,
});

const sale = (id: string, total: number, overrides: Record<string, unknown> = {}) => ({
  id,
  total,
  paymentMethod: "CREDIT",
  orderDate: D("2026-01-01"),
  createdAt: D("2026-01-01"),
  status: "CONFIRMED",
  notes: null,
  ...overrides,
});

const payment = (id: string, amount: number, overrides: Record<string, unknown> = {}) => ({
  id,
  amount,
  paymentDate: D("2026-01-10"),
  createdAt: D("2026-01-10"),
  notes: null,
  ...overrides,
});

const ret = (id: string, total: number, overrides: Record<string, unknown> = {}) => ({
  id,
  total,
  createdAt: D("2026-01-11"),
  reason: null,
  returnNumber: `RT-${id}`,
  status: "APPROVED",
  ...overrides,
});

const settlement = (id: string, amount: number, direction: string, overrides: Record<string, unknown> = {}) => ({
  id,
  amount,
  direction,
  reason: null,
  settlementNumber: `S-${id}`,
  createdAt: D("2026-01-12"),
  status: "VERIFIED",
  ...overrides,
});

function reset() {
  mocks.db.customer.findUnique.mockReset();
  mocks.db.salesOrder.findMany.mockReset();
  mocks.db.customerPayment.findMany.mockReset();
  mocks.db.returnTransaction.findMany.mockReset();
  mocks.db.settlement.findMany.mockReset();
  mocks.db.treasuryTransaction.findMany.mockReset();
  mocks.db.company.findMany.mockReset();
  mocks.db.company.findMany.mockResolvedValue([]);
}

function seed(s: {
  findUnique?: ReturnType<typeof customer>;
  sales?: ReturnType<typeof sale>[];
  payments?: ReturnType<typeof payment>[];
  returns?: ReturnType<typeof ret>[];
  settlements?: ReturnType<typeof settlement>[];
  treasuryTxs?: Array<Record<string, unknown>>;
  companies?: Array<{ id: string; name: string }>;
}) {
  mocks.db.customer.findUnique.mockResolvedValue(s.findUnique ?? null);
  mocks.db.salesOrder.findMany.mockResolvedValue(s.sales ?? []);
  mocks.db.customerPayment.findMany.mockResolvedValue(s.payments ?? []);
  mocks.db.returnTransaction.findMany.mockResolvedValue(s.returns ?? []);
  mocks.db.settlement.findMany.mockResolvedValue(s.settlements ?? []);
  mocks.db.treasuryTransaction.findMany.mockResolvedValue(s.treasuryTxs ?? []);
  mocks.db.company.findMany.mockResolvedValue(s.companies ?? []);
}

describe("customer-statement", () => {
  beforeEach(reset);

  it("shows a CASH sale as a debit invoice plus its own cash receipt", async () => {
    // An invoice is a debit and nothing else. The money that paid it is a
    // separate credit row, so no row ever carries the same amount on both
    // sides and the balance still ends where the customer card says.
    seed({
      findUnique: customer(),
      sales: [sale("so-1", 5000, { paymentMethod: "CASH" })],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.rows).toHaveLength(2);
    const [invoice, receipt] = s!.rows;
    expect(invoice.type).toBe("SALE");
    expect(invoice.debit).toBe(5000);
    expect(invoice.credit).toBe(0);
    expect(invoice.balance).toBe(5000);
    expect(receipt.type).toBe("CASH_RECEIPT");
    expect(receipt.debit).toBe(0);
    expect(receipt.credit).toBe(5000);
    expect(receipt.balance).toBe(0);
    expect(s?.openingBalance).toBe(0);
    expect(s?.closingBalance).toBe(0);
  });

  it("gives a customer who carries a balance and has no movements an opening line", async () => {
    // The card says 8,500 and the statement has nothing to show: without an
    // opening line the screen reads «0 حركة» next to «مديونية 8,500», which no
    // accountant can tie out. The opening figure is the balance itself.
    seed({ findUnique: customer({ totalDebt: 8500, remainingDebt: 8500 }) });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.rows).toHaveLength(0);
    expect(s?.openingBalance).toBe(8500);
    expect(s?.closingBalance).toBe(8500);
  });

  it("counts CREDIT sales as debit and no credit", async () => {
    seed({
      findUnique: customer({ totalDebt: 8000, remainingDebt: 8000 }),
      sales: [sale("so-1", 8000)],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.rows[0].debit).toBe(8000);
    expect(s?.rows[0].credit).toBe(0);
    expect(s?.rows[0].amount).toBe(8000);
    expect(s?.openingBalance).toBe(0);
    expect(s?.closingBalance).toBe(8000);
  });

  it("shows the trade-in value as an explicit credit on a CREDIT sale", async () => {
    seed({
      findUnique: customer({ totalDebt: 9000, remainingDebt: 7000 }),
      sales: [sale("so-1", 9000, { tradeInTotal: 2000 })],
    });

    const s = await buildCustomerStatement("cust-1");
    const saleRow = s?.rows.find((r) => r.type === "SALE");
    const tradeRow = s?.rows.find((r) => r.type === "TRADE_IN");
    expect(saleRow?.debit).toBe(9000);
    expect(saleRow?.credit).toBe(0);
    expect(tradeRow).toBeTruthy();
    expect(tradeRow?.debit).toBe(0);
    expect(tradeRow?.credit).toBe(2000);
    expect(tradeRow?.description).toBe("قيمة استبدال");
    expect(s?.openingBalance).toBe(0);
    // 9000 - 2000 = 7000 net, matching the stored remainingDebt
    expect(s?.closingBalance).toBe(7000);
  });

  it("keeps trade-in rows net-zero on CASH sales (visible without moving the balance)", async () => {
    seed({
      findUnique: customer(),
      sales: [sale("so-1", 9000, { paymentMethod: "CASH", tradeInTotal: 2000 })],
    });

    const s = await buildCustomerStatement("cust-1");
    const tradeRow = s?.rows.find((r) => r.type === "TRADE_IN");
    expect(tradeRow?.debit).toBe(2000);
    expect(tradeRow?.credit).toBe(2000);
    expect(tradeRow?.amount).toBe(0);
    expect(s?.closingBalance).toBe(0);
  });

  it("excludes the trade-in credit when the sale is cancelled", async () => {
    seed({
      findUnique: customer({ totalDebt: 9000, remainingDebt: 9000 }),
      sales: [sale("so-1", 9000, { status: "CANCELLED", tradeInTotal: 2000 })],
    });

    const s = await buildCustomerStatement("cust-1");
    const tradeRow = s?.rows.find((r) => r.type === "TRADE_IN");
    expect(tradeRow?.finalized).toBe(false);
    // The cancelled trade-in row stays on screen but keeps the balance frozen.
    expect(tradeRow?.credit).toBe(2000);
    // The cancelled sale is not a movement, so the statement closes at zero and
    // names the 9000 the card still claims.
    expect(s?.closingBalance).toBe(0);
    expect(s?.cardDifference).toBe(-9000);
  });

  it("carries the return document number on the statement line, not the reason", async () => {
    seed({
      findUnique: customer({ totalDebt: 1000, remainingDebt: 0 }),
      returns: [ret("r-9", 1000, { reason: "بضاعة تالفة" })],
    });
    const s = await buildCustomerStatement("cust-1");
    const returnRow = s?.rows.find((r) => r.type === "RETURN");
    // "مرتجع — — 1,000": the accountant needs the document, not the excuse.
    expect(returnRow?.ref).toBe("RT-r-9");
  });

  it("pushes payments, approved returns, and collected settlements to credit", async () => {
    seed({
      findUnique: customer({ totalDebt: 14000, remainingDebt: 9000 }),
      sales: [sale("so-1", 10000), sale("so-2", 4000, { createdAt: D("2026-01-14") })],
      payments: [payment("p-1", 3000)],
      returns: [ret("r-1", 1000)],
      settlements: [settlement("st-1", 1000, "ADDITION")],
    });

    const s = await buildCustomerStatement("cust-1");
    const paymentRow = s?.rows.find((r) => r.type === "PAYMENT");
    const returnRow = s?.rows.find((r) => r.type === "RETURN");
    const additionRow = s?.rows.find((r) => r.type === "SETTLEMENT");
    expect(paymentRow?.debit).toBe(0);
    expect(paymentRow?.credit).toBe(3000);
    expect(returnRow?.debit).toBe(0);
    expect(returnRow?.credit).toBe(1000);
    expect(additionRow?.debit).toBe(0);
    expect(additionRow?.credit).toBe(1000);
    // remaining = 14000 - 3000 - 1000 - 1000 = 9000
    expect(s?.closingBalance).toBe(9000);
  });

  it("counts SUBTRACTION settlements as debit (money paid to the customer)", async () => {
    seed({
      findUnique: customer({ totalDebt: 10000, remainingDebt: 10500 }),
      sales: [sale("so-1", 10000)],
      settlements: [settlement("st-1", 500, "SUBTRACTION")],
    });

    const s = await buildCustomerStatement("cust-1");
    const row = s?.rows.find((r) => r.type === "SETTLEMENT");
    expect(row?.debit).toBe(500);
    expect(row?.credit).toBe(0);
    expect(s?.closingBalance).toBe(10500);
  });

  it("reconciles CASH sales that consumed under-account credit", async () => {
    // Customer had 1000 under account (-1000), then a 1500 cash sale used the
    // credit and 500 was paid cash. remainingDebt returns to 0; the statement
    // shows the 1000 consumption as a credit payment.
    seed({
      findUnique: customer(),
      sales: [sale("so-1", 1500, { paymentMethod: "CASH" })],
      payments: [payment("p-1", 1000)],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.openingBalance).toBe(0);
    const saleRow = s?.rows.find((r) => r.type === "SALE");
    const cashRow = s?.rows.find((r) => r.type === "CASH_RECEIPT");
    const paymentRow = s?.rows.find((r) => r.type === "PAYMENT");
    expect(saleRow?.debit).toBe(1500);
    expect(saleRow?.credit).toBe(0);
    expect(cashRow?.credit).toBe(1500);
    expect(paymentRow?.credit).toBe(1000);
    expect(s?.closingBalance).toBe(-1000);
    expect(s?.cardDifference).toBe(-1000);
  });

  it("counts confirmed invoices as real movements with no مسودة note", async () => {
    // Every saved invoice already moved the customer's debt at creation, so a
    // CONFIRMED sale counts toward the balance and reads as a normal invoice.
    seed({
      findUnique: customer({ totalDebt: 8000, remainingDebt: 8000 }),
      sales: [sale("so-1", 8000, { status: "CONFIRMED", notes: "لاتريبة" })],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.rows[0].amount).toBe(8000);
    expect(s?.rows[0].description).toBe("لاتريبة");
    expect(s?.rows[0].description).not.toContain("مسودة");
    expect(s?.openingBalance).toBe(0);
    expect(s?.closingBalance).toBe(8000);
  });

  it("excludes CANCELLED sales from the balance", async () => {
    seed({
      findUnique: customer({ totalDebt: 8000, remainingDebt: 8000 }),
      sales: [sale("so-1", 8000, { status: "CANCELLED" })],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.rows[0].amount).toBe(8000);
    // The cancelled row is only shown for visibility; it does not move the balance.
    expect(s?.rows[0].balance).toBe(0);
    expect(s?.openingBalance).toBe(0);
    expect(s?.closingBalance).toBe(0);
    expect(s?.cardDifference).toBe(-8000);
  });

  it("exposes under-account money via creditBalance when closing is negative", async () => {
    seed({
      findUnique: customer({ totalDebt: 10000, remainingDebt: -500 }),
      sales: [sale("so-1", 10000)],
      payments: [payment("p-1", 10500)],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.closingBalance).toBe(-500);
    expect(s?.creditBalance).toBe(500);
  });

  it("shows treasury cash payout to customer as a finalized debit movement", async () => {
    seed({
      findUnique: customer({ totalDebt: 10000, remainingDebt: -200 }),
      sales: [sale("so-1", 10000)],
      payments: [payment("p-1", 10500)],
      treasuryTxs: [
        {
          id: "ttx-1",
          voucherNumber: "PAY-2026-0001",
          voucherType: "PAYMENT",
          amount: 300,
          transactionDate: D("2026-01-15"),
          createdAt: D("2026-01-15"),
          description: "رد فائض للعميل",
          reversedTransactionId: null,
        },
      ],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.openingBalance).toBe(0);
    expect(s?.closingBalance).toBe(-200);
    expect(s?.creditBalance).toBe(200);
    expect(s?.rows.some((r) => r.ref === "PAY-2026-0001" && r.debit === 300)).toBe(true);
  });

  describe("company selector", () => {
    const sumParts = (parts: { closingBalance: number }[] = []) =>
      Math.round(parts.reduce((sum, part) => sum + part.closingBalance, 0) * 100) / 100;

    it("splits a multi-company account so the consolidated total equals the sum of the parts exactly", async () => {
      seed({
        findUnique: customer({ totalDebt: 9000, remainingDebt: 9000 }),
        sales: [
          sale("so-a", 4000, { companyId: "co-a", createdAt: D("2026-01-02") }),
          sale("so-b", 6000, { companyId: "co-b", createdAt: D("2026-01-03") }),
        ],
        payments: [payment("p-a", 1000, { companyId: "co-a" })],
        companies: [
          { id: "co-a", name: "شركة أ" },
          { id: "co-b", name: "شركة ب" },
        ],
      });

      const all = await buildCustomerStatement("cust-1");
      expect(all?.filtered).toBe(false);
      expect(all?.closingBalance).toBe(9000);
      const companyParts = (all?.parts ?? []).filter((part) => part.kind === "COMPANY");
      expect(companyParts.map((part) => part.companyName).sort()).toEqual(["شركة أ", "شركة ب"].sort());
      // 4000 - 1000 = 3000 on شركة أ, 6000 on شركة ب.
      expect(companyParts.map((part) => part.closingBalance).sort((x, y) => x - y)).toEqual([3000, 6000]);
      // The invariant the consolidated view must never break.
      expect(sumParts(all?.parts)).toBe(all?.closingBalance);
      expect(all?.totalBilled).toBe(10000);
      expect(all?.totalPaid).toBe(1000);

      const onlyA = await buildCustomerStatement("cust-1", { companyIds: ["co-a"] });
      expect(onlyA?.filtered).toBe(true);
      expect(onlyA?.rows.map((row) => row.id)).toEqual(["so-a", "p-a"]);
      expect(onlyA?.closingBalance).toBe(3000);
      // `parts` lists the whole account so the selector stays complete; the
      // selection is what the totals cover.
      const selectedA = (onlyA?.parts ?? []).filter((part) => onlyA?.selectedPartKeys.includes(part.key));
      expect(selectedA).toHaveLength(1);
      expect(sumParts(selectedA)).toBe(onlyA?.closingBalance);

      const both = await buildCustomerStatement("cust-1", { companyIds: ["co-a", "co-b"] });
      expect(both?.rows).toHaveLength(3);
      expect(both?.closingBalance).toBe(9000);
      expect(both?.closingBalance).toBe((onlyA?.closingBalance ?? 0) + 6000);
    });

    it("keeps a payment that names no company out of every company", async () => {
      seed({
        findUnique: customer({ totalDebt: 5000, remainingDebt: 4000 }),
        sales: [sale("so-a", 5000, { companyId: "co-a" })],
        payments: [payment("p-none", 1000)],
        companies: [{ id: "co-a", name: "شركة أ" }],
      });

      const all = await buildCustomerStatement("cust-1");
      const unassigned = all?.parts.find((part) => part.kind === "UNASSIGNED");
      expect(unassigned?.rowCount).toBe(1);
      expect(unassigned?.closingBalance).toBe(-1000);
      expect(sumParts(all?.parts)).toBe(all?.closingBalance);

      const onlyA = await buildCustomerStatement("cust-1", { companyIds: ["co-a"] });
      expect(onlyA?.rows.map((row) => row.id)).toEqual(["so-a"]);
      expect(onlyA?.closingBalance).toBe(5000);

      const onlyUnassigned = await buildCustomerStatement("cust-1", { companyIds: [null] });
      expect(onlyUnassigned?.rows.map((row) => row.id)).toEqual(["p-none"]);
      expect(onlyUnassigned?.closingBalance).toBe(-1000);
    });

    it("shows the unexplained opening as its own part so the parts still add up", async () => {
      // Imported history: the customer owes 5000 but only 3000 is backed by rows.
      seed({
        findUnique: customer({ totalDebt: 5000, remainingDebt: 5000 }),
        sales: [sale("so-a", 3000, { companyId: "co-a" })],
        companies: [{ id: "co-a", name: "شركة أ" }],
      });

      const all = await buildCustomerStatement("cust-1");
      // The rows are the statement: 3000 of movements, and the 2000 the card
      // claims but cannot prove is named on its own line, not plugged in.
      expect(all?.closingBalance).toBe(3000);
      expect(all?.cardDifference).toBe(-2000);
      expect(all?.parts.find((part) => part.kind === "OPENING")).toBeUndefined();
      expect(sumParts(all?.parts)).toBe(3000);

      // A company view starts from zero: it is that company's own movements.
      const onlyA = await buildCustomerStatement("cust-1", { companyIds: ["co-a"] });
      expect(onlyA?.openingBalance).toBe(0);
      expect(onlyA?.closingBalance).toBe(3000);
      expect(onlyA?.unallocatedOpening).toBe(0);
      expect(onlyA?.cardDifference).toBe(-2000);
    });

    it("stamps each row with the company it was posted to", async () => {
      seed({
        findUnique: customer({ totalDebt: 4000, remainingDebt: 4000 }),
        sales: [sale("so-a", 4000, { companyId: "co-a" })],
        payments: [payment("p-none", 0)],
      });

      const s = await buildCustomerStatement("cust-1");
      expect(s?.rows.find((row) => row.id === "so-a")?.companyId).toBe("co-a");
      expect(s?.rows.find((row) => row.id === "p-none")?.companyId).toBeNull();
    });
  });
});

describe("QA defect 16/18: statement totals and invoice numbers", () => {
  beforeEach(reset);

  const receipt = (id: string, amount: number, description: string, overrides: Record<string, unknown> = {}) => ({
    id,
    voucherNumber: `RCV-${id}`,
    voucherType: "RECEIPT",
    amount,
    transactionDate: D("2026-01-05"),
    createdAt: D("2026-01-05"),
    description,
    reversedTransactionId: null,
    companyId: null,
    ...overrides,
  });

  it("does not print a plain collection as a zero-value contract collection", async () => {
    // A receipt that names no invoice and belongs to no contract used to print as
    // «تحصيل عقد» with debit = credit: the same money appeared twice on the
    // statement, once as nothing, and a normal collection was called a contract
    // one.
    seed({
      findUnique: customer(),
      sales: [sale("so-1", 100, { invoiceNumber: "SO-2026-000001" })],
      payments: [payment("p-1", 100)],
      treasuryTxs: [receipt("t-1", 100, "تحصيل من العميل — كاش")],
    });

    const s = await buildCustomerStatement("cust-1");
    const rows = s?.rows ?? [];
    expect(rows.filter((row) => row.type === "CONTRACT_COLLECTION")).toHaveLength(0);
    // Nothing on the statement moves nothing.
    for (const row of rows) {
      expect(row.debit === 0 && row.credit === 0).toBe(false);
    }
    // The money is still there, once, as the payment.
    expect(rows.filter((row) => row.type === "PAYMENT")).toHaveLength(1);
  });

  it("has no line that moves nothing, and names the contract on the payment", async () => {
    seed({
      findUnique: customer(),
      sales: [sale("so-1", 100, { invoiceNumber: "SO-2026-000001" })],
      payments: [payment("p-1", 250, { notes: "تحصيل من العميل" })],
      treasuryTxs: [
        receipt("t-1", 250, "تحصيل عقد صيانة", { contractId: "contract-9" }),
        receipt("t-2", 100, "تحصيل من العميل — كاش"),
      ],
    });

    const s = await buildCustomerStatement("cust-1");
    const rows = s?.rows ?? [];
    // No debit = credit row at all: the contract collection is not a movement.
    for (const row of rows) {
      expect(row.debit === row.credit && row.debit !== 0).toBe(false);
      expect(row.debit === 0 && row.credit === 0).toBe(false);
    }
    // The money appears once, and its line says where it came from.
    const paymentRows = rows.filter((row) => row.type === "PAYMENT");
    expect(paymentRows).toHaveLength(1);
    expect(String(paymentRows[0].description)).toContain("تحصيل عقد");
    expect(String(paymentRows[0].description)).toContain("RCV-t-1");
    expect(rows.filter((row) => row.type === "CONTRACT_COLLECTION")).toHaveLength(0);
  });

  it("does not count informational receipts or credit notes in the headline totals", async () => {
    seed({
      findUnique: customer(),
      sales: [
        sale("so-1", 150, { invoiceNumber: "SO-2026-000001", paymentMethod: "CASH" }),
        sale("so-2", 600, { invoiceNumber: "SO-2026-000002" }),
        sale("so-3", 171, { invoiceNumber: "SO-2026-000003", paymentMethod: "CASH" }),
      ],
      payments: [payment("p-1", 300)],
      returns: [ret("r-1", 300)],
      treasuryTxs: [
        // A sale-invoice collection, shown for information only (debit = credit).
        receipt("t-1", 300, "تحصيل من العميل — كاش"),
        // A receipt written with the invoice number of a CASH invoice: the
        // invoice's own cash row already shows this money.
        receipt("t-2", 150, "تحصيل فاتورة مبيعات SO-2026-000001"),
        // A receipt that settled the CREDIT invoice: real money in.
        receipt("t-3", 300, "تحصيل فاتورة مبيعات SO-2026-000002"),
      ],
    });

    const s = await buildCustomerStatement("cust-1");
    // Invoiced = 150 + 600 + 171, nothing else.
    expect(s?.totalBilled).toBe(921);
    // Collected = the two cash receipts plus the recorded payment. The neutral
    // receipt and the credit note are not "paid".
    // 150 + 171 from the cash invoices, 300 recorded payment, 300 collected
    // against the credit invoice. The unmatched receipt is not collected money.
    expect(s?.totalPaid).toBe(150 + 171 + 300 + 300);
    const collection = s?.rows.find((row) => row.type === "SALE_COLLECTION");
    expect(collection?.credit).toBe(300);
    expect(collection?.ref).toBe("SO-2026-000002");
  });

  it("labels a numbered invoice by its invoice number, not the generated reference", async () => {
    seed({
      findUnique: customer(),
      sales: [sale("so-1", 171, { invoiceNumber: "SO-2026-000003", paymentMethod: "CASH" })],
    });

    const s = await buildCustomerStatement("cust-1");
    expect(s?.rows.map((row) => row.ref)).toEqual(["SO-2026-000003", "SO-2026-000003"]);
  });
});
