import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {
    workshopPartMovement: { findFirst: vi.fn(), update: vi.fn() },
  },
  actor: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.actor, requirePageAccess: mocks.actor }));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { PATCH } from "@/app/api/workshop/movements/[id]/route";

const call = (body: unknown) =>
  PATCH(
    new Request("http://localhost/api/workshop/movements/m1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "m1" }) },
  );

describe("PATCH /api/workshop/movements/[id] (T22)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue({ id: "u1" });
    mocks.db.workshopPartMovement.findFirst.mockResolvedValue({ id: "m1" });
    mocks.db.workshopPartMovement.update.mockResolvedValue({ id: "m1" });
  });

  it("saves the description and turns the form date into a Date", async () => {
    const res = await call({ description: "بيان جديد", date: "2026-12-04T10:30" });
    expect(res.status).toBe(200);
    const data = mocks.db.workshopPartMovement.update.mock.calls[0][0].data;
    expect(data.description).toBe("بيان جديد");
    expect(data.date).toBeInstanceOf(Date);
  });

  it("rejects an empty description with a clear message", async () => {
    const res = await call({ description: "   " });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("البيان مطلوب");
    expect(mocks.db.workshopPartMovement.update).not.toHaveBeenCalled();
  });
});
