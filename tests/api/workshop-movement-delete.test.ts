import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    workshopPartMovement: { update: vi.fn() },
    approvalLog: { create: vi.fn() },
  };
  return {
    tx,
    db: {
      workshopPartMovement: { findFirst: vi.fn() },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
    actor: vi.fn(),
  };
});

vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.actor, requirePageAccess: mocks.actor }));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { DELETE } from "@/app/api/workshop/movements/[id]/route";

const call = (body?: unknown, query = "") =>
  DELETE(
    new Request(`http://localhost/api/workshop/movements/m1${query}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ id: "m1" }) },
  );

describe("DELETE /api/workshop/movements/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue({ id: "u1", name: "مدير" });
    mocks.db.workshopPartMovement.findFirst.mockResolvedValue({ id: "m1", receivedAt: null });
    mocks.tx.workshopPartMovement.update.mockResolvedValue({ id: "m1" });
    mocks.tx.approvalLog.create.mockResolvedValue({ id: "log1" });
  });

  it("refuses a delete with no reason and keeps the movement", async () => {
    const res = await call({});
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe("DELETE_REASON_REQUIRED");
    expect(mocks.tx.workshopPartMovement.update).not.toHaveBeenCalled();
  });

  it("refuses a reason shorter than three characters", async () => {
    const res = await call({ reason: "  غ  " });
    expect(res.status).toBe(400);
    expect(mocks.tx.workshopPartMovement.update).not.toHaveBeenCalled();
  });

  it("soft-deletes the movement and records the reason in the approval log", async () => {
    const res = await call({ reason: "اتسجلت مرتين بالغلط" });
    expect(res.status).toBe(200);
    const update = mocks.tx.workshopPartMovement.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: "m1" });
    expect(update.data.deletedAt).toBeInstanceOf(Date);
    expect(update.data.updatedById).toBe("u1");
    const log = mocks.tx.approvalLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("DELETE_WORKSHOP_MOVEMENT");
    expect(log.entityId).toBe("m1");
    expect(log.notes).toBe("اتسجلت مرتين بالغلط");
  });

  it("still accepts the reason in the query string and notes a confirmed receipt", async () => {
    mocks.db.workshopPartMovement.findFirst.mockResolvedValue({ id: "m1", receivedAt: new Date() });
    const res = await call(undefined, `?reason=${encodeURIComponent("حركة غلط")}`);
    expect(res.status).toBe(200);
    const log = mocks.tx.approvalLog.create.mock.calls[0][0].data;
    expect(log.notes).toContain("حركة غلط");
    expect(log.notes).toContain("مؤكدة الاستلام");
  });

  it("answers 404 for a movement that is already gone", async () => {
    mocks.db.workshopPartMovement.findFirst.mockResolvedValue(null);
    const res = await call({ reason: "اتسجلت مرتين بالغلط" });
    expect(res.status).toBe(404);
    expect(mocks.tx.workshopPartMovement.update).not.toHaveBeenCalled();
  });
});
