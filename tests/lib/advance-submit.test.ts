import { describe, expect, it, vi } from "vitest";
import { submitAdvanceRequest, advanceFormProblem } from "@/lib/hr/advance-submit";

/**
 * Pressing «تسجيل وطلب السلفة» on the live screen sent no request at all and
 * said nothing. Whatever closed the form that day, the request now has one path
 * that always reports back, and these tests hold it to that.
 */
const payload = {
  employeeId: "emp-1",
  treasuryId: "t-1",
  amount: 200,
  deductMonth: 12,
  deductYear: 2026,
  requestDate: "2026-12-24",
  reason: "ظرف شخصي",
  clientRequestId: "req-1",
};

const answer = (status: number, body: Record<string, unknown> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("the advance form always sends, and always answers", () => {
  it("posts a new advance to the advances endpoint", async () => {
    const fetchImpl = answer(201, { id: "adv-1" });
    const result = await submitAdvanceRequest(fetchImpl as never, payload, { editing: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/hr/advances");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ employeeId: "emp-1", amount: 200, clientRequestId: "req-1" });
    expect(result).toMatchObject({ ok: true, status: 201 });
  });

  it("puts an edit to the same endpoint", async () => {
    const fetchImpl = answer(200, { id: "adv-1" });
    await submitAdvanceRequest(fetchImpl as never, { ...payload, id: "adv-1" }, { editing: true });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("PUT");
  });

  it("carries a refusal back instead of throwing", async () => {
    const fetchImpl = answer(400, { code: "INVALID_AMOUNT", error: "المبلغ غير صالح" });
    const result = await submitAdvanceRequest(fetchImpl as never, payload, { editing: false });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(result.data).toMatchObject({ code: "INVALID_AMOUNT" });
  });

  it("turns a network failure into an answer the screen can show", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("Failed to fetch");
    });
    const result = await submitAdvanceRequest(fetchImpl as never, payload, { editing: false });
    expect(result.ok).toBe(false);
    expect(result.data.code).toBe("NETWORK");
    expect(String(result.data.error)).toContain("مفيش اتصال");
  });

  it("keeps a 409 refusal (rule warning, insufficient balance) readable", async () => {
    const fetchImpl = answer(409, { code: "RULE_WARNING", warnings: ["تجاوز الحد المسموح"] });
    const result = await submitAdvanceRequest(fetchImpl as never, payload, { editing: false });
    expect(result.status).toBe(409);
    expect(result.data).toMatchObject({ code: "RULE_WARNING" });
  });
});

describe("the form refuses to send nonsense", () => {
  it("asks for an employee and a positive amount before anything is sent", () => {
    expect(advanceFormProblem({ employeeId: "", amount: "200" })).toContain("الموظف");
    expect(advanceFormProblem({ employeeId: "emp-1", amount: "0" })).toContain("مبلغ");
    expect(advanceFormProblem({ employeeId: "emp-1", amount: "كلام" })).toContain("مبلغ");
    expect(advanceFormProblem({ employeeId: "emp-1", amount: "200" })).toBeNull();
  });
});
