/**
 * The journal list after one entry is deleted.
 *
 * The «X قيد» badge in the header is the server's own count, and the reader who
 * deletes an entry expects it to move with the row they just removed. Waiting
 * for the next refetch left it reading the old number until a full reload, so
 * the list keeps its own truth: the row goes, the count goes down by one, and an
 * emptied page steps back instead of showing nothing.
 */
export function afterEntryDeleted<T extends { id: string }>(
  state: { entries: T[]; total: number; page: number },
  deletedId: string,
): { entries: T[]; total: number; page: number } {
  const entries = state.entries.filter((entry) => entry.id !== deletedId);
  const removed = entries.length !== state.entries.length;
  const total = removed ? Math.max(0, state.total - 1) : state.total;
  // A page that is now empty and is not the first one has nothing to show; the
  // reader belongs on the page before it.
  const page = entries.length === 0 && state.page > 1 ? state.page - 1 : state.page;
  return { entries, total, page };
}
