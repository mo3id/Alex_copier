import { POST as createSalesOrder } from "../route";
import { authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";

/**
 * What an invoice will change, before it is saved.
 *
 * Same body to the same handler the save uses, marked as a preview: the handler
 * runs the real create inside a transaction it always rolls back and answers
 * with the figures — the customer's debt and the shelf each line comes off.
 */
export async function POST(request: Request) {
  const actor = await requireAction("sales", "add");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.text();
  const headers = new Headers(request.headers);
  headers.set("x-impact-preview", "1");
  headers.set("content-type", "application/json");
  return createSalesOrder(new Request(request.url, { method: "POST", headers, body }));
}
