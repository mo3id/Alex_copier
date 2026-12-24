import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { firstStockMovementError, validateStockMovementForm } from "@/lib/stock-movement-form";

/**
 * The «إضافة حركة مخزون» button that did nothing.
 *
 * Measured on the walk: warehouse, quantity and type filled, Save pressed three
 * times, no movement and no message. The screen validated in the middle of its
 * handler and only painted small red lines under the fields, so from the Save
 * button a missing item looked like a dead button. The rules moved into a
 * function the screen calls, the first one is said out loud, and a dropped
 * request no longer leaves the button spinning.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const page = read("src/app/(dashboard)/inventory/page.tsx");
const t = (key: string) => key;

const FILLED = {
  warehouseId: "wh-1",
  productId: "p-1",
  quantity: 2,
  movementType: "SALE_OUT",
  notes: "",
};

describe("the form says what is missing instead of doing nothing", () => {
  it("a complete form passes", () => {
    expect(validateStockMovementForm(FILLED, t)).toEqual({});
  });

  it("names the item when only warehouse, quantity and type were filled", () => {
    const errors = validateStockMovementForm({ ...FILLED, productId: "" }, t);
    expect(errors).toEqual({ productId: "ui.choosingTheItemIsRequired" });
    // And it is the first thing said out loud, not a line above the fold.
    expect(firstStockMovementError(errors)).toBe("ui.choosingTheItemIsRequired");
  });

  it("names the warehouse and the quantity too", () => {
    expect(validateStockMovementForm({ ...FILLED, warehouseId: "" }, t)).toEqual({
      warehouseId: "ui.choosingTheWarehouseIsRequired",
    });
    expect(validateStockMovementForm({ ...FILLED, quantity: 0 }, t)).toEqual({
      quantity: "ui.theQuantityMustBeGreater",
    });
    expect(validateStockMovementForm({ ...FILLED, quantity: Number.NaN }, t)).toEqual({
      quantity: "ui.theQuantityMustBeGreater",
    });
  });

  it("an adjustment without a reason is refused before the request", () => {
    // The server refuses it (ADJUSTMENT_REASON_REQUIRED); the person filling
    // the form should hear it without a round trip that reads like a failure.
    expect(validateStockMovementForm({ ...FILLED, movementType: "ADJUSTMENT" }, t)).toEqual({
      notes: "ui.theAdjustmentNeedsAReason",
    });
    expect(validateStockMovementForm({ ...FILLED, movementType: "ADJUSTMENT_IN", notes: "جرد" }, t)).toEqual({});
    // A movement that has a document behind it does not need a note.
    expect(validateStockMovementForm({ ...FILLED, movementType: "PURCHASE_IN" }, t)).toEqual({});
  });

  it("the message order follows the fields on the screen", () => {
    const all = validateStockMovementForm(
      { warehouseId: "", productId: "", quantity: 0, movementType: "ADJUSTMENT", notes: "" },
      t,
    );
    expect(firstStockMovementError(all)).toBe("ui.choosingTheWarehouseIsRequired");
  });
});

describe("the screen uses the rules and cannot fail in silence", () => {
  it("validates through the shared function", () => {
    expect(page).toContain("const nextErrors = validateStockMovementForm(form, t);");
  });

  it("shows the first error as a toast, not only a red line", () => {
    expect(page).toContain('toastError(firstStockMovementError(nextErrors) ?? t("common.error"));');
  });

  it("a dropped request ends with a message and a working button", () => {
    expect(page).toContain('toastError(t("ui.couldNotSaveTheMovement"));');
    // setSaving in a finally: a rejected fetch used to leave the button disabled.
    expect(page).toContain("} finally {\n      setSaving(false);\n    }");
  });

  it("the reason field carries its own error", () => {
    expect(page).toContain("{fieldErrors.notes && <p");
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.theAdjustmentNeedsAReason).toContain("سبب");
    expect(en.ui.theAdjustmentNeedsAReason).toContain("reason");
  });
});
