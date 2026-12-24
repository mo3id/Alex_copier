import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * «رفض متوقع» in the error inbox had no source: a refusal is an answer the
 * route returns, not an exception, so the reporter that only ran in the catch
 * never saw one. The section stayed empty for ever while the system refused
 * dozens of actions a day.
 */

process.env.DATABASE_URL = "postgres://test/test";

const created: Array<Record<string, unknown>> = [];
let duplicateExists = false;

const prismaMock = {
  errorReport: {
    findFirst: async () => (duplicateExists ? { id: "existing" } : null),
    create: async ({ data }: { data: Record<string, unknown> }) => {
      created.push(data);
      return { id: `r-${created.length}`, ...data };
    },
  },
};

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const { withApiErrors } = await import("@/lib/api-errors");

const answer = (status: number, body: Record<string, unknown>) =>
  withApiErrors(async () => Response.json(body, { status }));

const request = (path: string) => new Request(`http://localhost${path}`, { method: "POST" });

describe("a refused action is stored as a refusal, not as a fault", () => {
  beforeEach(() => {
    created.length = 0;
    duplicateExists = false;
  });

  it("records a 409 whose code is an expected refusal", async () => {
    const handler = answer(409, {
      code: "INSUFFICIENT_BALANCE",
      messageAr: "الرصيد مش كفاية",
      messageEn: "Not enough balance",
    });
    const res = await handler(request("/api/treasury/payment"));
    expect(res.status).toBe(409);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: "REFUSAL", code: "INSUFFICIENT_BALANCE", path: "/api/treasury/payment", action: "POST" });
    expect(String(created[0].messageAr)).toContain("الرصيد");
  });

  it("does not record a validation answer nobody classed as a refusal", async () => {
    const handler = answer(400, { code: "VALIDATION_FAILED", messageAr: "بيانات غير صالحة" });
    await handler(request("/api/sales"));
    expect(created).toHaveLength(0);
  });

  it("does not record a successful answer", async () => {
    const handler = answer(200, { ok: true });
    await handler(request("/api/sales"));
    expect(created).toHaveLength(0);
  });

  it("keeps one row per refusal instead of one per retry", async () => {
    duplicateExists = true;
    const handler = answer(409, { code: "PERIOD_LOCKED", messageAr: "الفترة مقفولة" });
    await handler(request("/api/treasury/receipt"));
    expect(created).toHaveLength(0);
  });

  it("still answers the caller exactly as the route did", async () => {
    const handler = answer(409, { code: "PERIOD_LOCKED", messageAr: "الفترة مقفولة", messageEn: "Period locked" });
    const res = await handler(request("/api/treasury/receipt"));
    expect(await res.json()).toMatchObject({ code: "PERIOD_LOCKED", messageAr: "الفترة مقفولة" });
  });
});
