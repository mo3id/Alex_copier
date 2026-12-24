import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A preview must not write. `previewInRollback` runs the save inside one
 * transaction and then rolls the whole thing back, so these tests watch the two
 * things that matter: the caller still gets the save's own result, and the
 * transaction is always aborted — never committed — whatever the run did.
 */

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  notificationCreate: vi.fn(async () => ({ id: "n1" })),
  notificationsEnabled: vi.fn(async () => true),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: mocks.transaction,
    notification: { create: mocks.notificationCreate },
    appSetting: { findUnique: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/background-tasks", () => ({
  getBackgroundTasksEnabled: mocks.notificationsEnabled,
}));

import { previewInRollback } from "@/lib/preview";
import { createNotification } from "@/lib/notifications";
import { isPreviewMode } from "@/lib/preview-context";

/** A transaction that records what ran and how it ended. */
function fakeTransaction() {
  const log: { committed: boolean; aborted: boolean; writes: string[] } = {
    committed: false,
    aborted: false,
    writes: [],
  };
  mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      write: async (row: string) => {
        log.writes.push(row);
      },
    };
    try {
      const result = await fn(tx);
      log.committed = true;
      return result;
    } catch (error) {
      log.aborted = true;
      throw error;
    }
  });
  return log;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("previewInRollback", () => {
  it("returns what the save returned and rolls the transaction back anyway", async () => {
    const log = fakeTransaction();
    const result = await previewInRollback(async (tx) => {
      await (tx as unknown as { write: (row: string) => Promise<void> }).write("voucher");
      return { balanceAfter: 7000 };
    });

    expect(result).toEqual({ balanceAfter: 7000 });
    // The write ran, and the transaction was aborted rather than committed.
    expect(log.writes).toEqual(["voucher"]);
    expect(log.committed).toBe(false);
    expect(log.aborted).toBe(true);
  });

  it("brings a refusal back to the screen instead of hiding it", async () => {
    const log = fakeTransaction();
    const refusal = Object.assign(new Error("لا يمكن حذف حركة داخل فترة رواتب مقفلة"), {
      code: "PERIOD_LOCKED",
      status: 409,
    });

    await expect(
      previewInRollback(async () => {
        throw refusal;
      }),
    ).rejects.toMatchObject({ code: "PERIOD_LOCKED" });

    // A refused preview still leaves the database untouched.
    expect(log.aborted).toBe(true);
    expect(log.committed).toBe(false);
  });

  it("reaches nothing outside the database: no notification is created by a preview", async () => {
    fakeTransaction();
    let insidePreview = false;

    await previewInRollback(async () => {
      insidePreview = isPreviewMode();
      await createNotification({ userId: "u1", title: "تم الصرف", message: "سند صرف جديد" });
      return { ok: true };
    });

    expect(insidePreview).toBe(true);
    // The rollback cannot undo a notification that reached a person, so a
    // preview never creates one in the first place.
    expect(mocks.notificationCreate).not.toHaveBeenCalled();
  });

});
