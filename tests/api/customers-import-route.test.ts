import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildTemplateCsv } from "@/lib/csv";

const mocks = vi.hoisted(() => {
  const tx = {
    customer: { create: vi.fn() },
    customerLedger: { createMany: vi.fn() },
  };
  const prisma = {
    customer: { findMany: vi.fn(), create: vi.fn() },
    customerLedger: { createMany: vi.fn() },
    company: { findMany: vi.fn() },
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  return { prisma, tx, requireAuth: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
// The route now guards on the "import" action rather than page access alone.
// These tests decide who is allowed by role, so the action guard answers from
// the same permission table the old inline check used.
vi.mock("@/lib/auth-helpers", async () => {
  const { hasPageAccess } = await import("@/lib/permissions");
  return {
    requireAuth: mocks.requireAuth,
    requireAction: async (page: string) => {
      const user = await mocks.requireAuth();
      if (!user) return null;
      return hasPageAccess((user as { role?: string }).role, page as never) ? user : null;
    },
  };
});

import { POST } from "@/app/api/customers/import/route";

function makeRequest(payload: object) {
  return new Request("http://localhost/api/customers/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const manager = { role: "GENERAL_MANAGER" };
const employee = { role: "EMPLOYEE" };

describe("POST /api/customers/import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.customer.findMany.mockResolvedValue([
      { name: "عميل موجود", phone: "01000000000" },
    ]);
    mocks.prisma.company.findMany.mockResolvedValue([]);
    let next = 1;
    mocks.tx.customer.create.mockImplementation(async () => ({ id: `cust_${next++}` }));
    mocks.tx.customerLedger.createMany.mockResolvedValue({ count: 1 });
  });

  it("returns 401 when unauthenticated", async () => {
    mocks.requireAuth.mockResolvedValue(null);
    const res = await POST(makeRequest({ csv: "name\nx" }));
    expect(res.status).toBe(401);
    expect(mocks.tx.customer.create).not.toHaveBeenCalled();
  });

  it("returns 403 for roles without customers page access", async () => {
    mocks.requireAuth.mockResolvedValue(employee);
    const res = await POST(makeRequest({ csv: "name\nx" }));
    expect(res.status).toBe(403);
    expect(mocks.tx.customer.create).not.toHaveBeenCalled();
  });

  it("returns 400 when csv body is missing", async () => {
    mocks.requireAuth.mockResolvedValue(manager);
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
  });

  it("imports valid Arabic rows and returns created count", async () => {
    mocks.requireAuth.mockResolvedValue(manager);

    const csv = buildTemplateCsv(
      ["name", "phone"],
      [
        ["محمد أحمد", "01001234567"],
        ["شركة النيل، فرع سموحة", "01112223334"],
      ]
    );
    const res = await POST(makeRequest({ csv, mode: "commit" }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.created).toBe(2);
    expect(data.errors).toEqual([]);
    expect(mocks.tx.customer.create).toHaveBeenCalledTimes(2);

    const arg = mocks.tx.customer.create.mock.calls[0][0];
    expect(arg.data.name).toBe("محمد أحمد");
    expect(arg.data).toMatchObject({ customerType: "INDIVIDUAL", creditLimit: 0 });
  });

  it("links the customer to every company named in the file", async () => {
    mocks.requireAuth.mockResolvedValue(manager);
    mocks.prisma.company.findMany.mockResolvedValue([
      { id: "company-machines", name: "Machines Wholesale", nameAr: "شركة جملة آلات" },
      { id: "company-sectors", name: "Sector Co", nameAr: "شركة القطاعي" },
    ]);

    const csv = buildTemplateCsv(
      ["name", "phone", "الشركات", "جهة الاتصال", "العنوان", "المدينة", "المحافظة", "الرقم الضريبي", "حد الائتمان", "شروط الدفع"],
      [[
        "عميل بشركتين",
        "01001112223",
        "شركة جملة آلات، شركة القطاعي",
        "أ. سعيد",
        "شارع الجمهورية",
        "الإسكندرية",
        "الإسكندرية",
        "123-456-789",
        "50000",
        "آجل 30 يوم",
      ]]
    );
    const res = await POST(makeRequest({ csv, mode: "commit" }));
    const data = await res.json();

    expect(data.created).toBe(1);
    // The customer keeps the first company as its owning company and gets one
    // ledger per named company, which is what puts it under each company tab.
    const created = mocks.tx.customer.create.mock.calls[0][0].data;
    expect(created.companyId).toBe("company-machines");
    expect(created).toMatchObject({
      contactPerson: "أ. سعيد",
      address: "شارع الجمهورية",
      city: "الإسكندرية",
      governorate: "الإسكندرية",
      taxNumber: "123-456-789",
      creditLimit: 50000,
      paymentTerms: "آجل 30 يوم",
    });

    const ledgers = mocks.tx.customerLedger.createMany.mock.calls[0][0].data;
    expect(ledgers.map((row: { companyId: string }) => row.companyId)).toEqual([
      "company-machines",
      "company-sectors",
    ]);
  });

  it("reports a company name that does not exist instead of importing the row", async () => {
    mocks.requireAuth.mockResolvedValue(manager);
    mocks.prisma.company.findMany.mockResolvedValue([
      { id: "company-machines", name: "Machines Wholesale", nameAr: "شركة جملة آلات" },
    ]);

    const csv = buildTemplateCsv(
      ["name", "الشركات"],
      [["عميل", "شركة غير موجودة"]]
    );
    const res = await POST(makeRequest({ csv }));
    const data = await res.json();

    expect(data.created).toBe(0);
    expect(data.errors[0]).toMatchObject({ field: "companyNames" });
    expect(mocks.tx.customer.create).not.toHaveBeenCalled();
  });

  it("is atomic: a single bad row blocks the whole file with row-level errors", async () => {
    mocks.requireAuth.mockResolvedValue(manager);

    const csv = buildTemplateCsv(
      ["name", "email"],
      [
        ["عميل صالح", ""],
        ["عميل خاطئ", "بريد-غير-صالح"],
      ]
    );
    const res = await POST(makeRequest({ csv }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.created).toBe(0);
    expect(data.errors.length).toBeGreaterThan(0);
    expect(data.errors[0]).toMatchObject({ field: "email" });
    expect(mocks.tx.customer.create).not.toHaveBeenCalled();
  });

  it("detects duplicates against existing database rows", async () => {
    mocks.requireAuth.mockResolvedValue(manager);

    const csv = buildTemplateCsv(["name", "phone"], [["عميل موجود", "01000000000"]]);
    const res = await POST(makeRequest({ csv, mode: "commit" }));
    const data = await res.json();

    expect(data.created).toBe(0);
    expect(data.errors[0].message).toContain("موجود بالفعل");
    expect(mocks.tx.customer.create).not.toHaveBeenCalled();
  });

  it("previews a file without writing anything", async () => {
    mocks.requireAuth.mockResolvedValue(manager);

    const csv = buildTemplateCsv(["name", "phone"], [["عميل معاينة", "01005556667"]]);
    const res = await POST(makeRequest({ csv, mode: "preview" }));
    const data = await res.json();

    // The dialog shows a preview first, so a preview must never create rows.
    expect(data.created).toBe(0);
    expect(data.ready).toBe(1);
    expect(data.preview).toBe(true);
    expect(mocks.tx.customer.create).not.toHaveBeenCalled();
  });

  it("reports an unknown header as a warning instead of dropping it silently", async () => {
    mocks.requireAuth.mockResolvedValue(manager);
    mocks.prisma.customer.findMany.mockResolvedValue([]);

    const csv = buildTemplateCsv(["name", "mystery_col"], [["أحمد", "قيمة"]]);
    const res = await POST(makeRequest({ csv, mode: "commit" }));
    const data = await res.json();

    // An extra column from a newer build no longer rejects the file, but it is
    // never swallowed: the response names it so the screen can show it.
    expect(data.warnings.some((w: { field: string }) => w.field === "mystery_col")).toBe(true);
    expect(data.errors).toEqual([]);
    expect(mocks.tx.customer.create).toHaveBeenCalled();
  });
});
