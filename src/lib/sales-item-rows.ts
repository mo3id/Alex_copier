/**
 * The lines of a sales invoice, and the arithmetic that follows them.
 *
 * Two lines were added to an invoice and the total fell back to the first line:
 * a fast second click ran `setItemRows([...itemRows, blank])` twice against the
 * same render, so the second add overwrote the first and the line vanished. The
 * list also keyed its rows by position, so deleting a line in the middle moved
 * every row below it onto another row's component.
 *
 * The functions here are pure: they take the list and return a new one, so a
 * caller cannot add against a stale copy, and every row carries its own id.
 */

export interface SalesItemRow {
  /** Stable identity for React and for the line's own components. */
  rowId: string;
  productId: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  priceTier: string;
  /** The store this line ships from; empty means the company's main warehouse. */
  warehouseId: string;
}

let rowCounter = 0;

export function nextRowId(): string {
  rowCounter += 1;
  return `line-${Date.now().toString(36)}-${rowCounter}`;
}

export function makeSalesItemRow(priceTier: string, rowId: string = nextRowId()): SalesItemRow {
  return { rowId, productId: "", quantity: "", unitPrice: "", discount: "", priceTier, warehouseId: "" };
}

/** The list with one more blank line at the end. */
export function appendItemRow(rows: SalesItemRow[], priceTier: string): SalesItemRow[] {
  return [...rows, makeSalesItemRow(priceTier)];
}

/** The list without the line at `index`. */
export function removeItemRow(rows: SalesItemRow[], index: number): SalesItemRow[] {
  return rows.filter((_, rowIndex) => rowIndex !== index);
}

/** One line changed; every other line keeps its object identity. */
export function updateItemRow(rows: SalesItemRow[], index: number, patch: Partial<SalesItemRow>): SalesItemRow[] {
  return rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row));
}

/** What one line adds to the invoice before the order-level discount and tax. */
export function itemRowAmount(row: SalesItemRow): number {
  const quantity = parseFloat(row.quantity) || 0;
  const price = parseFloat(row.unitPrice) || 0;
  const discount = parseFloat(row.discount) || 0;
  if (!(quantity > 0) || !(price >= 0)) return 0;
  return quantity * price - Math.min(discount, quantity * price);
}

/** The sum the invoice shows and the server must agree with. */
export function itemRowsSubtotal(rows: SalesItemRow[]): number {
  return rows.reduce((sum, row) => sum + itemRowAmount(row), 0);
}

/** The lines that will be sent: a row with no product, quantity or price is ignored. */
export function completeItemRows(rows: SalesItemRow[]): SalesItemRow[] {
  return rows.filter(
    (row) => Boolean(row.productId) || row.quantity.trim() !== "" || row.unitPrice.trim() !== "" || row.discount.trim() !== "",
  );
}
