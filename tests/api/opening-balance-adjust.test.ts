import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ت9: a posted opening balance had no way to be corrected.
 *
 * The only path was to reverse the whole entry and post everything again, so
 * one wrong customer meant re-typing the suppliers, the tills and the shelves.
 * The correction now posts the difference as its own small entry and moves the
 * one line it touches, leaving the original entry untouched in the journal.
 *
 * These tests hold the money side of that: which side each difference goes on,
 * that the card and the ledger move with it, that nothing is posted when there
 * is no difference, and that stock is refused instead of half-corrected.
 */

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    journalEntry: { findMany: vi.fn(), findUnique: vi.fn() },
    openingBalanceLine: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    customer: { findFirst: vi.fn(), update: vi.fn() },
    customerLedger: { findUnique: vi.fn(), upsert: vi.fn() },
    supplier: { findFirst: vi.fn() },
    supplierLedger: { findUnique: vi.fn(), upsert: vi.fn() },
    treasury: { findFirst: vi.fn(), update: vi.fn() },
    account: { findFirst: vi.fn() },
  };
  db["$transaction"] = vi.fn();
  return {
    db,
    postJournalEntry: vi.fn(),
    resolveAccountId: vi.fn(),
    AccountingError: class AccountingError extends Error {
      code: string;
      status?: number;
      constructor(message: string, code: string, status?: number) {
        super(message);
        this.code = code;
        this.status = status;
      }
    },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    canActOnCompany: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: (fn: (tx: unknown) => unknown) => fn(mocks.db),
  auditEntryDeletion: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: mocks.postJournalEntry,
  resolveAccountId: mocks.resolveAccountId,
  AccountingError: mocks.AccountingError,
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/company-scope", () => ({ canActOnCompany: mocks.canActOnCompany }));

import { POST } from "@/app/api/opening-balances/adjust/route";

const db = mocks.db;

const request = (body: unknown) =>
  new Request("http://localhost/api/opening-balances/adjust", {
    method: "POST",
    body: JSON.stringify(body),
  });

const base = {
  companyId: "company-1",
  reason: "الرقم اتكتب غلط في الورقة، والتصحيح من كشف المورد",
};

const openingEntry = { id: "entry-opening", entryNumber: "JE-2026-OPEN" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue({ id: "user-1", role: "ACCOUNTANT" });
  mocks.canActOnCompany.mockReturnValue(true);
  db.journalEntry.findMany.mockImplementation(async (args: any) =>
    args?.where?.referenceType === "OPENING_BALANCE" ? [openingEntry] : [],
  );
  db.journalEntry.findUnique.mockResolvedValue({ entryNumber: "JE-2026-FIX" });
  db.openingBalanceLine.findMany.mockImplementation(async (args: any) =>
    args?.where?.entryId?.in ? [{ amount: 5000 }] : [],
  );
  db.openingBalanceLine.create.mockResolvedValue({ id: "line-fix" });
  db.account.findFirst.mockResolvedValue({ id: "acc-equity" });
  mocks.resolveAccountId.mockImplementation(async (_tx: unknown, _company: string, role: string) => {
    const map: Record<string, string> = {
      CUSTOMER_RECEIVABLE: "acc-1100",
      SUPPLIER_PAYABLE: "acc-2001",
      CASH: "acc-cash",
    };
    return map[role] ?? "acc-other";
  });
  mocks.postJournalEntry.mockResolvedValue("entry-fix");
});

describe("ت9 — correcting one opening-balance line", () => {
  it("grows a customer's debt: debits the receivable and credits the opening account", async () => {
    db.customer.findFirst.mockResolvedValue({
      id: "cust-1",
      name: "عميل تيست",
      totalDebt: 5000,
      remainingDebt: 5000,
    });
    db.customerLedger.findUnique.mockResolvedValue({ balance: 5000 });

    const res = await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 8000 }));
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.delta).toBe(3000);
    expect(json.original).toBe(5000);
    expect(json.current).toBe(8000);
    expect(json.entryNumber).toBe("JE-2026-FIX");

    const posted = mocks.postJournalEntry.mock.calls[0][1];
    expect(posted.referenceType).toBe("OPENING_BALANCE_ADJUST");
    expect(posted.referenceId).toBe("entry-opening");
    expect(posted.description).toContain("تصحيح رصيد افتتاحي");
    expect(posted.description).toContain("عميل تيست");
    expect(posted.lines).toEqual([
      { accountId: "acc-1100", debit: 3000, credit: 0 },
      { accountId: "acc-equity", debit: 0, credit: 3000 },
    ]);

    // The card and the ledger move with the entry, or the screen and 1100 part ways.
    expect(db.customerLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { increment: 3000 } } }),
    );
    expect(db.customer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { totalDebt: { increment: 3000 }, remainingDebt: { increment: 3000 } },
      }),
    );
  });

  it("shrinks a customer's debt: the receivable is credited and the opening account debited", async () => {
    db.customer.findFirst.mockResolvedValue({
      id: "cust-1",
      name: "عميل تيست",
      totalDebt: 5000,
      remainingDebt: 5000,
    });
    db.customerLedger.findUnique.mockResolvedValue({ balance: 5000 });

    const res = await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 2000 }));
    expect(res.status).toBe(201);

    const posted = mocks.postJournalEntry.mock.calls[0][1];
    expect(posted.lines).toEqual([
      { accountId: "acc-equity", debit: 3000, credit: 0 },
      { accountId: "acc-1100", debit: 0, credit: 3000 },
    ]);
  });

  it("corrects a supplier payable in the positive figures the screen shows", async () => {
    db.supplier.findFirst.mockResolvedValue({ id: "sup-1", name: "مورد تيست" });
    // A credit lives in the ledger as a negative balance.
    db.supplierLedger.findUnique.mockResolvedValue({ balance: -7000 });

    const res = await POST(request({ ...base, kind: "SUPPLIER", refId: "sup-1", newAmount: 9000 }));
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.delta).toBe(2000);

    const posted = mocks.postJournalEntry.mock.calls[0][1];
    expect(posted.lines).toEqual([
      { accountId: "acc-equity", debit: 2000, credit: 0 },
      { accountId: "acc-2001", debit: 0, credit: 2000 },
    ]);
    expect(db.supplierLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { increment: -2000 } } }),
    );
  });

  it("moves a treasury's balance with the entry instead of rewriting its vouchers", async () => {
    db.treasury.findFirst.mockResolvedValue({ id: "tr-1", name: "خزينة تيست", currentBalance: 1000 });

    const res = await POST(request({ ...base, kind: "TREASURY", refId: "tr-1", newAmount: 2500 }));
    expect(res.status).toBe(201);

    const posted = mocks.postJournalEntry.mock.calls[0][1];
    expect(posted.lines).toEqual([
      { accountId: "acc-cash", debit: 1500, credit: 0 },
      { accountId: "acc-equity", debit: 0, credit: 1500 },
    ]);
    expect(db.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: 1500 } } }),
    );
  });

  it("stores the difference as a line against its own entry", async () => {
    db.customer.findFirst.mockResolvedValue({
      id: "cust-1",
      name: "عميل تيست",
      totalDebt: 5000,
      remainingDebt: 5000,
    });
    db.customerLedger.findUnique.mockResolvedValue({ balance: 5000 });

    await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 8000 }));

    expect(db.openingBalanceLine.create).toHaveBeenCalledWith({
      data: { companyId: "company-1", entryId: "entry-fix", kind: "CUSTOMER", refId: "cust-1", amount: 3000 },
    });
  });

  it("refuses when the correct figure is the figure already posted", async () => {
    db.customer.findFirst.mockResolvedValue({
      id: "cust-1",
      name: "عميل تيست",
      totalDebt: 5000,
      remainingDebt: 5000,
    });
    db.customerLedger.findUnique.mockResolvedValue({ balance: 5000 });

    const res = await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 5000 }));
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.code).toBe("NO_DIFFERENCE");
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
  });

  it("refuses when the company has no live opening entry to correct", async () => {
    db.journalEntry.findMany.mockResolvedValue([]);

    const res = await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 8000 }));
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.code).toBe("NO_OPENING_ENTRY");
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
  });

  it("sends a stock line to the stock adjustment screen instead of half-correcting it", async () => {
    const res = await POST(request({ ...base, kind: "STOCK", refId: "prod-1", newAmount: 12 }));
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.code).toBe("STOCK_CORRECTION_ELSEWHERE");
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
    expect(db.openingBalanceLine.create).not.toHaveBeenCalled();
  });

  it("insists on a reason, because the correction posts an entry", async () => {
    const res = await POST(
      request({ companyId: "company-1", kind: "CUSTOMER", refId: "cust-1", newAmount: 8000, reason: " " }),
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.code).toBe("REASON_REQUIRED");
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
  });

  it("will not correct a line of a company the actor cannot act on", async () => {
    mocks.canActOnCompany.mockReturnValue(false);

    const res = await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 8000 }));
    expect(res.status).toBe(403);
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
  });

  it("never edits or deletes the original entry", async () => {
    db.customer.findFirst.mockResolvedValue({
      id: "cust-1",
      name: "عميل تيست",
      totalDebt: 5000,
      remainingDebt: 5000,
    });
    db.customerLedger.findUnique.mockResolvedValue({ balance: 5000 });

    await POST(request({ ...base, kind: "CUSTOMER", refId: "cust-1", newAmount: 8000 }));

    // The route has no update/delete path for a journal entry at all: it only
    // reads them, and the one write goes through postJournalEntry.
    expect(db.journalEntry.findUnique).toHaveBeenCalledTimes(1);
    expect(db.journalEntry.update).toBeUndefined();
    expect(db.journalEntry.delete).toBeUndefined();
  });
});

describe("ت9 — two accountants and a repeated submit", () => {
  beforeEach(() => {
    db.customer.findFirst.mockResolvedValue({
      id: "cust-1",
      name: "عميل تيست",
      totalDebt: 8000,
      remainingDebt: 8000,
    });
    // The first accountant already corrected this line: the ledger now reads
    // 8,000 while the second accountant's screen still shows 5,000.
    db.customerLedger.findUnique.mockResolvedValue({ balance: 8000 });
    db.openingBalanceLine.findFirst.mockResolvedValue(null);
  });

  it("refuses a correction saved against a figure that has already moved", async () => {
    const res = await POST(
      request({
        ...base,
        kind: "CUSTOMER",
        refId: "cust-1",
        newAmount: 9000,
        expectedCurrent: 5000,
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.code).toBe("STALE_BALANCE");
    // Both figures are named: the one he saw and the one on the books.
    expect(json.error).toContain("5000");
    expect(json.error).toContain("8000");
    expect(mocks.postJournalEntry).not.toHaveBeenCalled();
    expect(db.customerLedger.upsert).not.toHaveBeenCalled();
  });

  it("applies the difference from the balance on the books, not from the screen", async () => {
    const res = await POST(
      request({
        ...base,
        kind: "CUSTOMER",
        refId: "cust-1",
        newAmount: 9000,
        expectedCurrent: 8000,
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(201);
    // 9,000 against the live 8,000 — never 4,000 against the stale 5,000.
    expect(json.delta).toBe(1000);
    const posted = mocks.postJournalEntry.mock.calls[0][1];
    expect(posted.lines).toEqual([
      { accountId: "acc-1100", debit: 1000, credit: 0 },
      { accountId: "acc-equity", debit: 0, credit: 1000 },
    ]);
  });

  it("does not post twice when the same attempt is saved again", async () => {
    const body = {
      ...base,
      kind: "CUSTOMER",
      refId: "cust-1",
      newAmount: 9000,
      expectedCurrent: 8000,
      clientRequestId: "attempt-1",
    };

    const first = await POST(request(body));
    expect(first.status).toBe(201);
    expect(mocks.postJournalEntry).toHaveBeenCalledTimes(1);
    expect(db.openingBalanceLine.create).toHaveBeenCalledTimes(1);

    // The retry finds the line the first attempt wrote and answers with its entry.
    db.openingBalanceLine.findFirst.mockResolvedValue({ entryId: "entry-fix" });
    const second = await POST(request(body));
    const json = await second.json();

    expect(second.status).toBe(200);
    expect(json.duplicateRequest).toBe(true);
    expect(json.entryNumber).toBe("JE-2026-FIX");
    expect(mocks.postJournalEntry).toHaveBeenCalledTimes(1);
    expect(db.openingBalanceLine.create).toHaveBeenCalledTimes(1);
    expect(db.customerLedger.upsert).toHaveBeenCalledTimes(1);
  });

  it("settles a race between two identical submits on the unique index", async () => {
    const body = {
      ...base,
      kind: "CUSTOMER",
      refId: "cust-1",
      newAmount: 9000,
      expectedCurrent: 8000,
      clientRequestId: "attempt-race",
    };

    // Both requests pass the pre-check, then one of them loses the insert.
    db.openingBalanceLine.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ entryId: "entry-fix" });
    db.openingBalanceLine.create.mockRejectedValueOnce({ code: "P2002" });

    const res = await POST(request(body));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.duplicateRequest).toBe(true);
    expect(json.entryNumber).toBe("JE-2026-FIX");
  });
});
