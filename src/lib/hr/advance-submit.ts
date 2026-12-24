/**
 * The one request an advance form makes.
 *
 * The QA round pressed «تسجيل وطلب السلفة» and no request left the browser at
 * all: the form closed, the fields went back to their defaults and nothing said
 * why. Whatever the reason was on that screen, the request itself now has one
 * path that cannot fail quietly — it returns what happened instead of throwing,
 * so the caller always has something to tell the person.
 */
export type AdvancePayload = {
  employeeId: string;
  treasuryId?: string | null;
  amount: number;
  deductMonth: number;
  deductYear: number;
  requestDate?: string | null;
  reason?: string | null;
  clientRequestId?: string | null;
  id?: string | null;
  force?: boolean;
  confirmInsufficientBalance?: boolean;
  insufficientBalanceReason?: string;
};

export type AdvanceResult =
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; status: number; data: Record<string, unknown> };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** POSTs a new advance, PUTs an edit. Never throws; a network failure is an answer too. */
export async function submitAdvanceRequest(
  fetchImpl: FetchLike,
  payload: AdvancePayload,
  options: { editing: boolean } = { editing: false },
): Promise<AdvanceResult> {
  const method = options.editing ? "PUT" : "POST";
  try {
    const response = await fetchImpl("/api/hr/advances", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: {
        code: "NETWORK",
        error: "مفيش اتصال بالسيرفر — الطلب مابوصلش. راجع الشبكة وحاول تاني.",
        network: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

/** The validation the form does before it sends anything. */
export function advanceFormProblem(values: { employeeId: string; amount: string | number }): string | null {
  if (!values.employeeId) return "اختر الموظف الأول";
  const amount = typeof values.amount === "number" ? values.amount : Number.parseFloat(String(values.amount));
  if (!Number.isFinite(amount) || amount <= 0) return "اكتب مبلغ صحيح أكبر من صفر";
  return null;
}
