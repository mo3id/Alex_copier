import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A machine created from the screen with a purchase date failed as a 500: the
 * date went to Prisma as the string "2026-12-21" and the database refused it.
 * Two real error reports from 22/12 are exactly that.
 */

const auth = { actor: { id: "u1", companyId: "company3" } as { id: string; companyId?: string } | null, allowed: true };

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => auth.actor,
  requirePageAccess: async () => (auth.allowed ? auth.actor : null),
  requireAction: async () => (auth.allowed ? auth.actor : null),
}));

const created: Array<Record<string, unknown>> = [];
const updated: Array<Record<string, unknown>> = [];

const prismaMock = {
  customer: { findUnique: async () => ({ id: "cust1" }) },
  company: { findUnique: async () => ({ id: "company3" }) },
  product: { findUnique: async () => ({ id: "p1" }) },
  machine: {
    create: async ({ data }: any) => {
      created.push(data);
      return { id: "m1", ...data };
    },
    update: async ({ data }: any) => {
      updated.push(data);
      return { id: "m1", ...data };
    },
    findUnique: async () => ({ id: "m1", companyId: "company3" }),
  },
  machineOwnerHistory: { create: async () => ({}) },
};

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const { POST } = await import("@/app/api/machines/route");
const { PUT } = await import("@/app/api/machines/[id]/route");

const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/machines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const put = (body: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost/api/machines/m1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "m1" }) },
  );

const base = {
  serialNumber: "TEST-MARATHON-1221",
  manufacturer: "Ricoh",
  model: "MP 2014",
  isColor: false,
  paperSize: "A4",
  purchasePrice: 5000,
  salePrice: 8000,
  purchaseDate: "2026-12-21",
  notes: "تيست",
  currentOwnerId: "cust1",
  companyId: "company3",
};

describe("a machine keeps its purchase date", () => {
  beforeEach(() => {
    created.length = 0;
    updated.length = 0;
    auth.actor = { id: "u1", companyId: "company3" };
    auth.allowed = true;
  });

  it("saves the date the form sent, as a real date", async () => {
    const res = await post(base);
    expect(res.status).toBeLessThan(400);
    expect(created).toHaveLength(1);
    expect(created[0].purchaseDate).toBeInstanceOf(Date);
    expect((created[0].purchaseDate as Date).toISOString()).toBe("2026-12-21T00:00:00.000Z");
  });

  it("refuses a date it cannot read, by name, before the database sees it", async () => {
    const res = await post({ ...base, purchaseDate: "21/12/2026" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_DATE" });
    expect(created).toHaveLength(0);
  });

  it("accepts a machine with no purchase date at all", async () => {
    const res = await post({ ...base, purchaseDate: "" });
    expect(res.status).toBeLessThan(400);
    expect(created[0].purchaseDate).toBeNull();
  });

  it("does the same when the date is edited later", async () => {
    const res = await put({ purchaseDate: "2026-11-30" });
    expect(res.status).toBeLessThan(400);
    expect(updated[0].purchaseDate).toBeInstanceOf(Date);
  });

  it("refuses an unreadable edit date too", async () => {
    const res = await put({ purchaseDate: "30/11/2026" });
    expect(res.status).toBe(400);
    expect(updated).toHaveLength(0);
  });
});
