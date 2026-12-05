import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn() }));

vi.mock("@/lib/auth-helpers", () => ({ requireAuth: mocks.requireAuth }));

import { POST } from "@/app/api/export/xlsx/route";

const payload = (body: unknown) =>
  new Request("http://localhost/api/export/xlsx", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /api/export/xlsx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
  });

  it("returns an xlsx workbook for the rows it was given", async () => {
    const res = await POST(
      payload({
        filename: "sales-2026-12-05",
        sheetName: "المبيعات",
        headers: ["رقم الطلب", "الإجمالي", "التاريخ"],
        rows: [["SO-ABC123", "1250.5", "2026-12-05"]],
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    expect(res.headers.get("content-disposition")).toContain("sales-2026-12-05.xlsx");
    const buffer = Buffer.from(await res.arrayBuffer());
    // A zip archive: every .xlsx starts with PK.
    expect(buffer.subarray(0, 2).toString()).toBe("PK");
    expect(buffer.byteLength).toBeGreaterThan(1000);
  });

  it("refuses an unauthenticated caller", async () => {
    mocks.requireAuth.mockResolvedValue(null);
    const res = await POST(payload({ headers: ["a"], rows: [] }));
    expect(res.status).toBe(401);
  });

  it("rejects a payload without headers or rows", async () => {
    const res = await POST(payload({ filename: "x" }));
    expect(res.status).toBe(400);
  });

  it("rejects more columns than the limit", async () => {
    const res = await POST(payload({ headers: Array.from({ length: 61 }, (_, i) => `h${i}`), rows: [] }));
    expect(res.status).toBe(400);
  });
});
