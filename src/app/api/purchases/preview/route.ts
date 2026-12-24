import { POST as createPurchaseOrder } from "../route";
import { authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";

/**
 * What a purchase order will change, before it is saved.
 *
 * It sends the same body to the same handler the save uses, marked as a preview:
 * the handler runs the real create inside a transaction it always rolls back and
 * answers with the figures instead of the order. One implementation, one set of
 * numbers — the window cannot promise an order the save will not make.
 */
export async function POST(request: Request) {
  // The preview is reachable on its own, so it answers to the same permission the
  // save does before it runs anything.
  const actor = await requireAction("purchases", "add");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.text();
  const headers = new Headers(request.headers);
  headers.set("x-impact-preview", "1");
  headers.set("content-type", "application/json");
  return createPurchaseOrder(
    new Request(request.url, { method: "POST", headers, body }),
  );
}
