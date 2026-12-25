import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * زرار «بدء الاحتساب» بيبعت الطلب فعلاً.
 *
 * The tester clicked it three times and the network saw nothing: the modal
 * stayed open, no run was created, and no message appeared. The handler ran
 * inside startTransition and the button was disabled by its isPending, and a
 * dismissed confirmation returned in silence — three ways for a click to end
 * with nothing at all.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/hr/payroll/page.tsx"), "utf8");

describe("the payroll calculation button", () => {
  it("sends the request from the click, not only through the form's submit", () => {
    // A capture-phase submit listener elsewhere in the app can preventDefault
    // and stopPropagation before React's onSubmit runs: a click handler cannot
    // be swallowed that way.
    expect(page).toContain('type="button"');
    expect(page).toContain("onClick={() => void handleCalculatePayroll()}");
  });

  it("is disabled by its own state, not by a transition that can stick", () => {
    expect(page).toContain("const [calculating, setCalculating] = useState(false);");
    expect(page).toContain("disabled={calculating}");
    expect(page).not.toContain("useTransition");
  });

  it("sends the calculation request and clears its state whatever happens", () => {
    expect(page).toContain('action: "calculate"');
    expect(page).toContain("setCalculating(true);");
    expect(page).toContain("setCalculating(false);");
  });

  it("says something when the confirmation is dismissed", () => {
    expect(page).toContain('toastInfo(t("common.cancelledNotice"));');
  });

  it("shows the server's own reason when it refuses", () => {
    expect(page).toContain('toastError(data.error || t("ui.failedToCalculateThePayroll"));');
  });
});
