/**
 * What the «إضافة حركة مخزون» form must hold before it is sent.
 *
 * The screen used to validate in the middle of its submit handler and only
 * paint small red lines under the fields. The person filling the form stands at
 * the Save button at the bottom, so a missing item looked exactly like a dead
 * button: no movement, no message, three tries. The rules live here so the
 * screen can say the first one out loud, and so the same rules are tested
 * without a browser.
 *
 * The adjustment reason is here too: the server refuses an adjustment with no
 * note (`ADJUSTMENT_REASON_REQUIRED`), and being told before the request is
 * better than a round trip that reads like a failure.
 */
export type StockMovementField = "warehouseId" | "productId" | "quantity" | "notes";

export interface StockMovementFormValues {
  warehouseId: string;
  productId: string;
  quantity: number;
  movementType: string;
  notes: string;
}

export type StockMovementErrors = Partial<Record<StockMovementField, string>>;

/** Movement types that take units out; the adjustment needs a written reason. */
const ADJUSTMENT_TYPES = ["ADJUSTMENT", "ADJUSTMENT_IN"];

export function validateStockMovementForm(
  form: StockMovementFormValues,
  t: (key: string) => string,
): StockMovementErrors {
  const errors: StockMovementErrors = {};
  if (!form.warehouseId) errors.warehouseId = t("ui.choosingTheWarehouseIsRequired");
  if (!form.productId) errors.productId = t("ui.choosingTheItemIsRequired");
  if (!Number.isFinite(form.quantity) || form.quantity <= 0) errors.quantity = t("ui.theQuantityMustBeGreater");
  if (ADJUSTMENT_TYPES.includes(form.movementType) && !String(form.notes ?? "").trim()) {
    errors.notes = t("ui.theAdjustmentNeedsAReason");
  }
  return errors;
}

/** The first thing to tell the person, in the order the fields appear. */
export function firstStockMovementError(errors: StockMovementErrors): string | null {
  for (const field of ["warehouseId", "productId", "quantity", "notes"] as StockMovementField[]) {
    if (errors[field]) return errors[field] as string;
  }
  return null;
}
