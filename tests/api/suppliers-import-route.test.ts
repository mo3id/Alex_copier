import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildTemplateCsv } from "@/lib/csv";

const mocks = vi.hoisted(() => ({
  prisma: {
    supplier: { findMany: vi.fn(), createMany: vi.fn() },
    company: { findMany: vi.fn() },
  },
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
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

import { POST } from "@/app/api/suppliers/import/route";

function makeRequest(payload: object) {
  return new Request("http://localhost/api/suppliers/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const manager = { role: "GENERAL_MANAGER" };

const HEADERS = ["name", "companyName", "contactName", "phone", "email", "address", "taxNumber"];

describe("POST /api/suppliers/import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(manager);
    mocks.prisma.supplier.findMany.mockResolvedValue([]);
    mocks.prisma.company.findMany.mockResolvedValue([
      { id: "company1", name: "Machines Wholesale", nameAr: "شركة جملة آلات" },
    ]);
    mocks.prisma.supplier.createMany.mockResolvedValue({ count: 1 });
  });

  it("previews without writing anything", async () => {
    const csv = buildTemplateCsv(HEADERS, [["مورد", "شركة جملة آلات", "أ. سعيد", "0100", "s@example.com", "القاهرة", "123"]]);
    const res = await POST(makeRequest({ csv, mode: "preview" }));
    const data = await res.json();

    expect(data.created).toBe(0);
    expect(data.ready).toBe(1);
    expect(mocks.prisma.supplier.createMany).not.toHaveBeenCalled();
  });

  it("writes the row once on commit, without passing the companyName column to Prisma", async () => {
    const csv = buildTemplateCsv(HEADERS, [["مورد", "شركة جملة آلات", "أ. سعيد", "0100", "s@example.com", "القاهرة", "123"]]);
    const res = await POST(makeRequest({ csv, mode: "commit" }));
    const data = await res.json();

    expect(data.created).toBe(1);
    expect(data.errors).toEqual([]);
    expect(mocks.prisma.supplier.createMany).toHaveBeenCalledTimes(1);

    // companyName is how the file names the owner; the column is resolved to
    // companyId and must not be spread into the write, which Prisma rejected
    // with an unknown-argument error before.
    const rows = mocks.prisma.supplier.createMany.mock.calls[0][0].data;
    expect(rows[0]).toMatchObject({ name: "مورد", companyId: "company1", contactName: "أ. سعيد" });
    expect(rows[0]).not.toHaveProperty("companyName");
  });

  it("reports an unknown company in Arabic instead of failing the request", async () => {
    const csv = buildTemplateCsv(HEADERS, [["مورد", "شركة غير موجودة", "", "", "", "", ""]]);
    const res = await POST(makeRequest({ csv, mode: "commit" }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.created).toBe(0);
    expect(data.errors[0].field).toBe("companyName");
    expect(data.errors[0].message).toContain("غير موجودة");
    expect(mocks.prisma.supplier.createMany).not.toHaveBeenCalled();
  });
});
