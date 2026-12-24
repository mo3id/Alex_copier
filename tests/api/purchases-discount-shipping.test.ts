import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: async () => "PO-2026-000001" }));

// Stateful in-memory fake: test data only, no database.
const mocks = vi.hoisted(() => {
  const state = {
    po: new Map<string, any>(),
    payments: [] as any[],
    journals: [] as any[],
    accounts: true,
    treasuries: new Map<string, any>(),
    txs: [] as any[],
    seq: 0,
  };
  const matches = (row: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]) => (v === null ? row[k] == null : typeof v === "object" ? true : row[k] === v));
  const db: any = {
    company: { findUnique: vi.fn(async () => ({ id: "co1" })) },
    supplier: { findUnique: vi.fn(async () => ({ id: "sup1", name: "Supplier 1", companyId: "co1" })) },
    product: { count: vi.fn(async (a: any) => (a?.where?.companyId?.not ? 0 : 1)), update: vi.fn() },
    warehouse: { findFirst: vi.fn(async () => ({ id: "wh1", companyId: "co1", isMain: true })) },
    warehouseInventory: { findUnique: vi.fn(), findMany: vi.fn(async () => []), update: vi.fn(), create: vi.fn(), upsert: vi.fn() },
    stockMovement: { create: vi.fn(), findMany: vi.fn(async () => []), deleteMany: vi.fn() },
    supplierPayment: {
      // The order's paid figure is recomputed from its payments, so the fake
      // answers the sum the same way the database would.
      aggregate: vi.fn(async ({ where }: any) => ({
        _sum: { amount: state.payments.filter((p) => p.purchaseOrderId === where.purchaseOrderId).reduce((sum, p) => sum + Number(p.amount || 0), 0) },
      })),
      findUnique: vi.fn(async ({ where }: any) => state.payments.find((p) => p.purchaseOrderId === where.purchaseOrderId) ?? null),
      create: vi.fn(async ({ data }: any) => { const row = { id: `sp${state.payments.length + 1}-${Math.random()}`, ...data }; state.payments.push(row); return row; }),
      update: vi.fn(async ({ where, data }: any) => { const r = state.payments.find((p) => p.id === where.id); Object.assign(r, data); return r; }),
      delete: vi.fn(async ({ where }: any) => { state.payments = state.payments.filter((p) => p.id !== where.id); }),
      deleteMany: vi.fn(async ({ where }: any) => {
        state.payments = state.payments.filter((p) => !(where.id ? p.id === where.id : p.purchaseOrderId === where.purchaseOrderId));
      }),
    },
    account: {
      // Only the numeric lookup answers: this chart has the standard codes but
      // none of the role name hints, so the resolver falls through to the code.
      findFirst: vi.fn(async ({ where }: any) => {
        if (!state.accounts) return null;
        if (where?.code) return { id: `acc-${where.code}`, code: where.code };
        // The posting path re-reads the resolved accounts by id before it
        // writes, to refuse an incomplete chart.
        if (where?.id) return { id: where.id, code: String(where.id).replace(/^acc-/, "") };
        return null;
      }),
    },
    // The posting path resolves each accounting role through the company's map
    // first; no map row means it falls back to the standard code.
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: {
      create: vi.fn(async ({ data }: any) => { const row = { id: `je${state.journals.length + 1}`, ...data, items: data.items.create }; state.journals.push(row); return row; }),
      deleteMany: vi.fn(async ({ where }: any) => { state.journals = state.journals.filter((j) => j.referenceId !== where.referenceId); }),
      // The posting path asks whether this order already has an entry before it
      // writes one, so the mock answers from the same state it writes into.
      // auditEntryDeletion reads each line's account, so the rows carry one.
      findMany: vi.fn(async ({ where }: any) => state.journals
        .filter((j) => !where?.referenceId || j.referenceId === where.referenceId)
        .filter((j) => {
          const rt = where?.referenceType;
          if (!rt) return true;
          if (typeof rt === "string") return j.referenceType === rt;
          const list = rt.in ?? rt.notIn ?? [];
          return rt.in ? list.includes(j.referenceType) : !list.includes(j.referenceType);
        })
        .map((j) => ({
          ...j,
          items: (j.items ?? []).map((i: any) => ({
            ...i,
            account: i.account ?? { code: String(i.accountId ?? "0000"), name: "حساب" },
          })),
        }))),
      count: vi.fn(async ({ where }: any) => {
        if (Array.isArray(where?.OR)) {
          return state.journals.filter((j) =>
            where.OR.some((cond: any) =>
              (!cond.referenceType || j.referenceType === cond.referenceType) &&
              (!cond.referenceId || j.referenceId === cond.referenceId),
            ),
          ).length;
        }
        return state.journals.filter((j) => !where?.referenceId || j.referenceId === where.referenceId).length;
      }),
    },
    purchaseOrder: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: "po1", status: "RECEIVED", invoiceNumber: null, ...data, items: (data.items?.create ?? []).map((i: any) => i) };
        state.po.set("po1", row); return row;
      }),
      findUnique: vi.fn(async ({ where }: any) => state.po.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: any) => {
        const { items: _i, ...rest } = data; void _i;
        const row = { ...state.po.get(where.id), ...rest }; state.po.set(where.id, row); return row;
      }),
      delete: vi.fn(async ({ where }: any) => { state.po.delete(where.id); }),
    },
    treasury: {
      findFirst: vi.fn(async () => state.treasuries.get("t1")),
      findUnique: vi.fn(async ({ where }: any) => state.treasuries.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: any) => {
        const t = state.treasuries.get(where.id);
        t.currentBalance += data.currentBalance.increment ?? -data.currentBalance.decrement; return { currentBalance: t.currentBalance };
      }),
      upsert: vi.fn(),
    },
    treasuryTransaction: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async ({ where }: any) => state.txs.filter((t) => matches(t, where))),
      findUnique: vi.fn(async ({ where }: any) =>
        state.txs.find((t) => (where.id ? t.id === where.id : t.reversedTransactionId === where.reversedTransactionId)) ?? null),
      create: vi.fn(async ({ data }: any) => { const row = { id: `tx${++state.seq}`, ...data }; state.txs.push(row); return row; }),
    },
    expense: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db, state, requireAuth: vi.fn(), requirePageAccess: vi.fn(), requireAction: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth, requirePageAccess: mocks.requirePageAccess, requireAction: mocks.requireAction,
}));

import { POST, } from "@/app/api/purchases/route";
import { PUT, DELETE } from "@/app/api/purchases/[id]/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };
const req = (url: string, method: string, body?: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const params = { params: Promise.resolve({ id: "po1" }) };
// 27,500 invoice: 55 x 500
const base = { companyId: "co1", supplierId: "sup1", status: "RECEIVED", orderDate: "2026-12-01", items: [{ productId: "p1", quantity: 55, unitPrice: 500 }] };

const treasuryOut = () => mocks.state.txs.filter((t) => t.direction === "OUT" && !t.reversedTransactionId);

describe("purchase invoice discount + shipping (test data only)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.po.clear(); mocks.state.payments = []; mocks.state.journals = []; mocks.state.accounts = true; mocks.state.txs.length = 0; mocks.state.seq = 0;
    mocks.state.treasuries.clear();
    mocks.state.treasuries.set("t1", { id: "t1", companyId: "co1", isActive: true, isDefault: true, currency: "EGP", currentBalance: 10000, allowNegative: true, type: "CASH" });
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.requireAction.mockResolvedValue(gm);
    mocks.db.$transaction.mockImplementation(async (cb: any) => {
      const snap = {
        po: new Map(Array.from(mocks.state.po.entries()).map(([k, v]) => [k, { ...v }])),
        payments: mocks.state.payments.map((p) => ({ ...p })),
        journals: mocks.state.journals.map((j) => ({ ...j })),
        treasuries: new Map(Array.from(mocks.state.treasuries.entries()).map(([k, v]) => [k, { ...v }])),
        txs: mocks.state.txs.map((t) => ({ ...t })),
        seq: mocks.state.seq,
      };
      try {
        return await cb(mocks.db);
      } catch (err) {
        mocks.state.po = snap.po;
        mocks.state.payments = snap.payments;
        mocks.state.journals = snap.journals;
        mocks.state.treasuries = snap.treasuries;
        mocks.state.txs = snap.txs;
        mocks.state.seq = snap.seq;
        throw err;
      }
    });
  });

  const entry = () => mocks.state.journals[0];
  // A rebuild no longer deletes the old entry: it reverses it and posts the
  // corrected one. The standing figure on an account is therefore the net of
  // every entry — a reversal carries the opposite side — so the helpers below
  // read the net, not one entry's lines.
  const netBy = (code: string, side: "debit" | "credit") =>
    mocks.state.journals
      .flatMap((j: any) => j.items ?? [])
      .filter((i: any) => i.accountId === `acc-${code}`)
      .reduce((n: number, i: any) => n + (side === "debit" ? i.debit - i.credit : i.credit - i.debit), 0);
  const sumBy = netBy;

  it("amount discount + shipping + partial payment: payment and shipping are treasury OUT, discount is not", async () => {
    mocks.state.treasuries.get("t1").currentBalance = 20000;
    const res = await POST(req("http://x/api/purchases", "POST", {
      ...base, paymentMethod: "CREDIT", paidAmount: 10000, discountType: "AMOUNT", discountValue: 5500, shippingCost: 1200,
    }));
    expect(res.status).toBe(201);
    const po = mocks.state.po.get("po1");
    expect(po).toMatchObject({ total: 22000, discountAmount: 5500, discountType: "AMOUNT", shippingCost: 1200, paidAmount: 10000, paymentStatus: "PARTIAL" });
    // supplier payment of 10,000 now carries a treasury and a treasury voucher
    expect(mocks.state.payments).toHaveLength(1);
    expect(mocks.state.payments[0]).toMatchObject({ amount: 10000, treasuryId: "t1" });
    const outs = treasuryOut();
    expect(outs.map((t) => t.amount).sort((a, b) => a - b)).toEqual([1200, 10000]);
    const pay = outs.find((t) => t.amount === 10000);
    expect(pay).toMatchObject({ partyType: "SUPPLIER", supplierId: "sup1", purchaseOrderId: "po1", supplierPaymentId: mocks.state.payments[0].id });
    expect(outs.find((t) => t.amount === 1200)).toMatchObject({ partyType: "OTHER", supplierId: null, supplierPaymentId: null });
    // treasury reduced by payment + shipping only (discount adds nothing)
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(20000 - 10000 - 1200);
    // supplier balance = net total - payments = 12,000 (shipping not included)
    expect(po.total - po.paidAmount).toBe(12000);
    // journal entry balances: Dr inventory 23,200 = Cr cash 11,200 + Cr payables 12,000
    expect(mocks.state.journals).toHaveLength(1);
    const dr = entry().items.reduce((n: number, i: any) => n + i.debit, 0);
    const cr = entry().items.reduce((n: number, i: any) => n + i.credit, 0);
    expect(dr).toBe(cr);
    expect(sumBy("1200", "debit")).toBe(23200);
    expect(sumBy("1001", "credit")).toBe(11200);
    expect(sumBy("2001", "credit")).toBe(12000);
    expect((await res.json()).warnings).toBeUndefined();
  });

  it("percentage discount, no payment, no shipping: no treasury movement, payables entry only", async () => {
    const res = await POST(req("http://x/api/purchases", "POST", {
      ...base, paymentMethod: "CREDIT", paidAmount: 0, discountType: "PERCENT", discountValue: 20,
    }));
    expect(res.status).toBe(201);
    expect(mocks.state.po.get("po1")).toMatchObject({ total: 22000, discountAmount: 5500, discountValue: 20, shippingCost: 0, paymentStatus: "PENDING" });
    expect(mocks.state.payments).toHaveLength(0);
    expect(mocks.state.txs).toHaveLength(0);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000);
    expect(sumBy("1200", "debit")).toBe(22000);
    expect(sumBy("2001", "credit")).toBe(22000);
    expect(sumBy("1001", "credit")).toBe(0);
  });

  it("cash invoice with % discount + shipping: supplier paid the net, shipping separate", async () => {
    // Enough in the treasury that the funds rule is not what this test is about.
    mocks.state.treasuries.get("t1").currentBalance = 100000;
    await POST(req("http://x/api/purchases", "POST", { ...base, paymentMethod: "CASH", discountType: "PERCENT", discountValue: 20, shippingCost: 300 }));
    expect(mocks.state.po.get("po1")).toMatchObject({ total: 22000, paidAmount: 22000, paymentStatus: "PAID" });
    expect(treasuryOut().map((t) => t.amount).sort((a, b) => a - b)).toEqual([300, 22000]);
    expect(sumBy("2001", "credit")).toBe(0);
    expect(sumBy("1001", "credit")).toBe(22300);
  });

  it("a missing chart of accounts refuses the invoice instead of saving it unposted", async () => {
    // This used to save the invoice with a warning and no entry, which left
    // stock and the supplier liability on the books with nothing in the ledger.
    // The route now refuses by name and points at the fix, so nothing half
    // saved is left behind.
    mocks.state.accounts = false;
    mocks.state.treasuries.get("t1").currentBalance = 100000;
    const res = await POST(req("http://x/api/purchases", "POST", { ...base, paymentMethod: "CASH", shippingCost: 100 }));
    expect(res.status).toBe(400);
    const body = await res.json();
    // resolveAccountId names the missing role first; either way the invoice is
    // refused and nothing is written.
    expect(["CHART_OF_ACCOUNTS_INCOMPLETE", "ACCOUNT_MISSING"]).toContain(body.code);
    expect(body.error).toContain("دليل حسابات الشركة");
    // The mock cannot undo its own writes, so what is asserted here is the
    // refusal and the absence of any ledger or treasury effect.
    expect(mocks.state.journals).toHaveLength(0);
    expect(treasuryOut()).toHaveLength(0);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(100000);
  });

  it("shipping alone can drive the treasury negative, but only after the numbers and a reason", async () => {
    // A treasury that allows an overdraft does not wave the payment through any
    // more: it asks first, with the numbers, and needs a written reason.
    const blocked = await POST(req("http://x/api/purchases", "POST", {
      ...base, paymentMethod: "CREDIT", paidAmount: 0, shippingCost: 15000,
    }));
    expect(blocked.status).toBe(409);
    const blockedBody = await blocked.json();
    expect(blockedBody.code).toBe("INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED");
    // Digits are Latin by house style (Arabic words, 123), so the message says
    // 15,000 even though it is written in Arabic.
    expect(blockedBody.error).toContain("15,000");
    expect(treasuryOut()).toHaveLength(0);

    const res = await POST(req("http://x/api/purchases", "POST", {
      ...base,
      paymentMethod: "CREDIT",
      paidAmount: 0,
      shippingCost: 15000,
      confirmInsufficientBalance: true,
      insufficientBalanceReason: "مصاريف نقل قبل التحصيل",
    }));
    expect(res.status).toBe(201);
    expect(treasuryOut()).toHaveLength(1);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(-5000);
  });

  it("refuses an edit that would put the total below what was already paid", async () => {
    await POST(req("http://x/api/purchases", "POST", { ...base, paymentMethod: "CREDIT", paidAmount: 5000 }));
    mocks.db.purchaseOrder.findUnique.mockImplementation(async ({ where }: any) => {
      const row = mocks.state.po.get(where.id);
      return row ? { ...row, items: [{ productId: "p1", quantity: 55, unitPrice: 500 }] } : null;
    });
    // One line at 100 instead of 55 at 500: the order would cost 100 while
    // 5,000 was already paid out of the treasury.
    const res = await PUT(req("http://x/api/purchases/po1", "PUT", {
      items: [{ productId: "p1", quantity: 1, unitPrice: 100 }],
      discountType: "AMOUNT",
      discountValue: 0,
    }), params);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("TOTAL_BELOW_PAID");
    expect(body.paidAmount).toBe(5000);
    // The order and the cash still agree: nothing was written.
    expect(mocks.state.po.get("po1")).toMatchObject({ total: 27500, paidAmount: 5000 });
  });

  it("rejects a discount larger than the invoice", async () => {
    const res = await POST(req("http://x/api/purchases", "POST", { ...base, discountType: "AMOUNT", discountValue: 30000 }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("DISCOUNT_EXCEEDS_TOTAL");
    expect(mocks.state.po.size).toBe(0);
  });

  it("editing payment/shipping reverses old vouchers and posts new ones; delete reverses everything", async () => {
    await POST(req("http://x/api/purchases", "POST", { ...base, paymentMethod: "CREDIT", paidAmount: 1000, shippingCost: 1200 }));
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000 - 1000 - 1200);
    mocks.db.purchaseOrder.findUnique.mockImplementation(async ({ where }: any) => {
      const row = mocks.state.po.get(where.id);
      return row ? { ...row, items: [{ productId: "p1", quantity: 55, unitPrice: 500 }] } : null;
    });
    const res = await PUT(req("http://x/api/purchases/po1", "PUT", { shippingCost: 500, paidAmount: 2000 }), params);
    expect(res.status).toBe(200);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000 - 2000 - 500);
    expect(mocks.state.po.get("po1")).toMatchObject({ shippingCost: 500, total: 27500, paidAmount: 2000 });
    expect(mocks.state.payments).toHaveLength(1);
    expect(mocks.state.payments[0].amount).toBe(2000);
    // the old entry is reversed, not deleted, so the ledger keeps both
    expect(mocks.state.journals.length).toBeGreaterThan(1);
    expect(sumBy("1001", "credit")).toBe(2500);
    expect(sumBy("2001", "credit")).toBe(25500);
    expect(sumBy("1200", "debit")).toBe(28000);

    const del = await DELETE(req("http://x/api/purchases/po1", "DELETE"), params);
    expect(del.status).toBe(200);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000);
    expect(mocks.state.payments).toHaveLength(0);
    // nothing deleted: every account nets to zero
    expect(sumBy("1001", "credit")).toBe(0);
    expect(sumBy("2001", "credit")).toBe(0);
    expect(sumBy("1200", "debit")).toBe(0);
  });

  it("a cash order stays fully paid after an edit even when the form sends paidAmount 0", async () => {
    // The cash order pays its whole total at the treasury when it is saved. An
    // edit that changes the total must move the paid amount with it: a form that
    // posts paid = 0 used to leave the order PENDING while the treasury had
    // already paid the new total, so the reports showed an unpaid invoice and a
    // missing sum of money at the same time.
    mocks.state.treasuries.get("t1").currentBalance = 1000000;
    const created = await POST(req("http://x/api/purchases", "POST", { ...base, paymentMethod: "CASH" }));
    expect(created.status).toBe(201);
    expect(mocks.state.po.get("po1")).toMatchObject({ total: 27500, paidAmount: 27500, paymentStatus: "PAID" });
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(1000000 - 27500);

    const res = await PUT(req("http://x/api/purchases/po1", "PUT", {
      notes: "",
      discountType: null,
      discountValue: 0,
      shippingCost: 0,
      shippingTreasuryId: null,
      paymentTreasuryId: "t1",
      paidAmount: 0,
      // A price-only edit moves the total without touching stock.
      items: [{ productId: "p1", quantity: 55, unitPrice: 400 }],
    }), params);
    expect(res.status).toBe(200);
    expect(mocks.state.po.get("po1")).toMatchObject({ total: 22000, paidAmount: 22000, paymentStatus: "PAID" });
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(1000000 - 22000);
    expect(sumBy("1001", "credit")).toBe(22000);
    expect(sumBy("2001", "credit")).toBe(0);
  });

  it("cancelling an invoice reverses its payment, shipping and journal entries", async () => {
    await POST(req("http://x/api/purchases", "POST", {
      ...base, paymentMethod: "CREDIT", paidAmount: 1000, shippingCost: 1200,
    }));
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000 - 1000 - 1200);
    mocks.db.purchaseOrder.findUnique.mockImplementation(async ({ where }: any) => {
      const row = mocks.state.po.get(where.id);
      return row ? { ...row, items: [{ productId: "p1", quantity: 55, unitPrice: 500 }] } : null;
    });
    const res = await PUT(req("http://x/api/purchases/po1", "PUT", { status: "CANCELLED" }), params);
    expect(res.status).toBe(200);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000);
    const activeOut = mocks.state.txs.filter(
      (t) => t.direction === "OUT" && !mocks.state.txs.some((r) => r.reversedTransactionId === t.id),
    );
    expect(activeOut).toHaveLength(0);
    expect(mocks.state.payments).toHaveLength(0);
    // the entry is reversed, never deleted: the net on every account is zero
    expect(mocks.state.journals.length).toBeGreaterThan(0);
    expect(sumBy("1001", "credit")).toBe(0);
    expect(sumBy("2001", "credit")).toBe(0);
    expect(sumBy("1200", "debit")).toBe(0);
  });

  it("legacy payment (no treasury) keeps old behaviour on edit: no surprise treasury movement", async () => {
    mocks.state.po.set("po1", { id: "po1", companyId: "co1", supplierId: "sup1", status: "RECEIVED", total: 5000, paidAmount: 5000, paymentMethod: "CASH", invoiceNumber: null, orderDate: new Date("2026-01-01"), shippingCost: 0, items: [] });
    mocks.state.payments.push({ id: "spL", purchaseOrderId: "po1", supplierId: "sup1", amount: 5000, treasuryId: null });
    mocks.db.purchaseOrder.findUnique.mockImplementation(async ({ where }: any) => {
      const row = mocks.state.po.get(where.id);
      return row ? { ...row, items: [{ productId: "p1", quantity: 10, unitPrice: 500 }] } : null;
    });
    const res = await PUT(req("http://x/api/purchases/po1", "PUT", { notes: "edit" }), params);
    expect(res.status).toBe(200);
    expect(mocks.state.txs).toHaveLength(0);
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(10000);
    expect(mocks.state.payments[0].id).toBe("spL");
  });

  it("legacy payment converts to a real treasury movement only when a treasury is explicitly picked", async () => {
    mocks.state.po.set("po1", { id: "po1", companyId: "co1", supplierId: "sup1", status: "RECEIVED", total: 5000, paidAmount: 5000, paymentMethod: "CASH", invoiceNumber: null, orderDate: new Date("2026-01-01"), shippingCost: 0, items: [] });
    mocks.state.payments.push({ id: "spL", purchaseOrderId: "po1", supplierId: "sup1", amount: 5000, treasuryId: null });
    mocks.db.purchaseOrder.findUnique.mockImplementation(async ({ where }: any) => {
      const row = mocks.state.po.get(where.id);
      return row ? { ...row, items: [{ productId: "p1", quantity: 10, unitPrice: 500 }] } : null;
    });
    const res = await PUT(req("http://x/api/purchases/po1", "PUT", { paymentTreasuryId: "t1" }), params);
    expect(res.status).toBe(200);
    expect(mocks.state.txs).toHaveLength(1);
    expect(mocks.state.txs[0]).toMatchObject({ amount: 5000, treasuryId: "t1", partyType: "SUPPLIER" });
    expect(mocks.state.treasuries.get("t1").currentBalance).toBe(5000);
    expect(mocks.state.payments).toHaveLength(1);
    expect(mocks.state.payments[0]).toMatchObject({ amount: 5000, treasuryId: "t1" });
  });
});
