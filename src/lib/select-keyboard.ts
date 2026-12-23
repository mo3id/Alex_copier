/**
 * Keyboard and layering rules for the app's one custom select.
 *
 * Two things the accountant could not do with the picker:
 *   - drive it from the keyboard: only ArrowDown and Enter worked, ArrowUp on
 *     the closed field did nothing, Home/End/PageUp/PageDown did nothing, and
 *     Escape threw the focus away instead of putting it back on the field
 *   - trust where the list appears: it was painted at a fixed z-index that sat
 *     under some of the app's dialogs, and it could open over the page header
 *
 * The rules live here as plain functions so a test can walk every key and every
 * overlap case without a browser.
 */

/** Above every overlay in the app (dialogs run 60, 70, 80, 85, 90, 100, 120). */
export const SELECT_PANEL_Z = 200;

/** How far PageUp/PageDown move the highlight. */
export const SELECT_PAGE_STEP = 10;

export type TriggerKeyAction =
  | { kind: "open"; highlight: number }
  | { kind: "toggle" }
  | { kind: "clear" }
  | null;

/**
 * A key pressed while the closed field has focus.
 *
 * ArrowUp opens on the last option and ArrowDown on the first, the way a native
 * select behaves: the accountant presses Up expecting the end of the list.
 */
export function triggerKeyAction(
  key: string,
  count: number,
  hasValue: boolean,
): TriggerKeyAction {
  switch (key) {
    case "ArrowDown":
      return { kind: "open", highlight: 0 };
    case "ArrowUp":
      return { kind: "open", highlight: Math.max(count - 1, 0) };
    case "Home":
      return { kind: "open", highlight: 0 };
    case "End":
      return { kind: "open", highlight: Math.max(count - 1, 0) };
    case "Enter":
    case " ":
    case "Spacebar":
      return { kind: "toggle" };
    case "Backspace":
    case "Delete":
      return hasValue ? { kind: "clear" } : null;
    default:
      return null;
  }
}

export type PanelKeyAction =
  | { kind: "move"; highlight: number }
  | { kind: "pick" }
  | { kind: "close"; restoreFocus: boolean }
  | null;

type Disabled = (index: number) => boolean;

/** The nearest selectable row at or past `index`, walking by `step`. */
export function nearestEnabled(
  index: number,
  step: number,
  count: number,
  isDisabled: Disabled = () => false,
): number {
  if (count <= 0) return 0;
  const clampedStart = Math.min(Math.max(index, 0), count - 1);
  if (!isDisabled(clampedStart)) return clampedStart;
  for (let i = clampedStart; i >= 0 && i < count; i += step) {
    if (!isDisabled(i)) return i;
  }
  for (let i = clampedStart; i >= 0 && i < count; i -= step) {
    if (!isDisabled(i)) return i;
  }
  return clampedStart;
}

/**
 * A key pressed while the list is open.
 *
 * Escape puts the focus back on the field; Tab closes and lets the focus move
 * on, because trapping it would break the form the picker sits in.
 */
export function panelKeyAction(
  key: string,
  highlight: number,
  count: number,
  isDisabled: Disabled = () => false,
): PanelKeyAction {
  if (count <= 0) {
    if (key === "Escape") return { kind: "close", restoreFocus: true };
    if (key === "Tab") return { kind: "close", restoreFocus: false };
    return null;
  }
  switch (key) {
    case "ArrowDown":
      return { kind: "move", highlight: nearestEnabled(highlight + 1, 1, count, isDisabled) };
    case "ArrowUp":
      return { kind: "move", highlight: nearestEnabled(highlight - 1, -1, count, isDisabled) };
    case "Home":
      return { kind: "move", highlight: nearestEnabled(0, 1, count, isDisabled) };
    case "End":
      return { kind: "move", highlight: nearestEnabled(count - 1, -1, count, isDisabled) };
    case "PageDown":
      return {
        kind: "move",
        highlight: nearestEnabled(highlight + SELECT_PAGE_STEP, 1, count, isDisabled),
      };
    case "PageUp":
      return {
        kind: "move",
        highlight: nearestEnabled(highlight - SELECT_PAGE_STEP, -1, count, isDisabled),
      };
    case "Enter":
      return isDisabled(highlight) ? null : { kind: "pick" };
    case "Escape":
      return { kind: "close", restoreFocus: true };
    case "Tab":
      return { kind: "close", restoreFocus: false };
    default:
      return null;
  }
}

/** Shortest list still worth showing when it has to be pushed below the header. */
const MIN_USEFUL_HEIGHT = 120;

/**
 * Keep the open list out of the page header.
 *
 * The list is positioned against the viewport, so a field near the top could
 * put the list over the header instead of under the field. When that happens,
 * push it below the header and cap its height so it still ends on screen. If
 * there is not enough room left, leave it alone: squeezing it to a sliver reads
 * as an empty list.
 */
export function clampBelowHeader(input: {
  top: number;
  height: number;
  headerBottom: number;
  viewportHeight: number;
  gap?: number;
}): { top: number; maxHeight: number } {
  const gap = input.gap ?? 4;
  const limit = input.headerBottom + gap;
  if (input.top >= limit) return { top: input.top, maxHeight: input.height };
  const available = input.viewportHeight - limit - gap;
  if (available < MIN_USEFUL_HEIGHT) return { top: input.top, maxHeight: input.height };
  return { top: limit, maxHeight: Math.min(input.height, available) };
}
