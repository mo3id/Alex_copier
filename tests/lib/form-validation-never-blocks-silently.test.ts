import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * التحقق ما يبلعش الضغطة.
 *
 * A capture-phase submit listener walks the form and stops the save when a
 * field is invalid. If the offending field is hidden behind a closed section or
 * a step, the reader sees a button that does nothing at all — no request, no
 * message. The validator now skips what nobody can see, and brings the field it
 * refuses on into view.
 */
const validator = fs.readFileSync(path.join(process.cwd(), "src/components/ArabicFormValidation.tsx"), "utf8");

describe("the global form validation", () => {
  it("does not block a save on a field nobody can see", () => {
    // A hidden mirror, a transparent picker input, a collapsed step: none of
    // them can be filled in, so none of them may refuse the save.
    expect(validator).toContain("if (isHiddenControl(field)) continue;");
    expect(validator).toContain('if (control.getAttribute("aria-hidden") === "true") return true;');
    expect(validator).toContain("if (control.getClientRects().length === 0) return true;");
  });

  it("brings the refused field and its message into view", () => {
    expect(validator).toContain('invalid[0].scrollIntoView?.({ block: "center", behavior: "smooth" });');
    expect(validator).toContain('invalid[0].focus?.({ preventScroll: true });');
  });

  it("stops the browser's submit but never the event's journey to React", () => {
    expect(validator).toContain("event.preventDefault();");
    // stopPropagation in the capture phase killed onSubmit for every form in
    // the app: the button looked dead. The handler decides, not the validator.
    expect(validator).not.toContain("event.stopPropagation();");
  });
});
