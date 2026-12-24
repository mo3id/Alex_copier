/**
 * The warehouse a printed invoice names in its header.
 *
 * The header used to name the company's main warehouse while each line carried
 * the store the goods actually left from, so one sheet said two things: the
 * header «شركة جملة قطع غيار» and the line «مخزن مصطفى رضوان». An accountant
 * reads the header as where the stock went.
 *
 * The rule: the header names the store the movement used. One invoice can ship
 * from more than one store, and a printed sheet that names two warehouses for
 * one sale is worse than one that names none — then the line column carries
 * each line's own store and the header says nothing.
 */
export function invoiceHeaderWarehouseName(
  lineWarehouseNames: (string | null | undefined)[],
  mainWarehouseName?: string | null,
): string | undefined {
  const named = Array.from(
    new Set(
      lineWarehouseNames
        .map((name) => (name ?? "").trim())
        .filter((name) => name !== ""),
    ),
  );
  if (named.length === 1) return named[0];
  if (named.length > 1) return undefined;
  // A line written before lines carried a store has none to name; the stock
  // went to the main store, and that is what the header should say.
  return mainWarehouseName?.trim() || undefined;
}
