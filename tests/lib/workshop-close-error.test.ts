import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const page = fs.readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/workshop-daily/page.tsx"),
  "utf8",
);

describe("إقفال يوم الورشة — أي فشل بيقول سببه", () => {
  it("shows the server's reason when the close is refused", () => {
    expect(page).toContain("setCloseError(msg)");
  });

  it("says something when the request never reaches the server", () => {
    expect(page).toContain('setCloseError(t("ui.anErrorOccurredWhileContacting"))');
  });

  it("still names the day it is closing", () => {
    expect(page).toContain("bookId: closeBookId");
  });
});
