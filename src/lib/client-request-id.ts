/**
 * An id for one save attempt.
 *
 * The server keeps one document per id, so a form that sends the same id twice —
 * a double click, a retried request — gets the document it already made instead
 * of a second one. The form makes a fresh id when it opens and throws it away
 * after a successful save.
 */
export function newClientRequestId(prefix: string): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return `${prefix}-${c.randomUUID()}`;
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
