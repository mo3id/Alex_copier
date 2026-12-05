import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildXlsx } from "@/lib/xlsx";

describe("real xlsx export", () => {
  it("writes a zip workbook with the sheet rows and a frozen header", () => {
    const bytes = buildXlsx(["الاسم", "المبلغ"], [["أحمد", "1000"]]);

    // ZIP local file header magic: PK\x03\x04.
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]),
    );

    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain("الاسم");
    // Plain numbers stay numeric cells so Excel can sum them.
    expect(sheet).toContain("<v>1000</v>");
  });

  it("escapes xml characters instead of creating formulas", () => {
    const bytes = buildXlsx(["h"], [["<b>&</b>"], ["=1+1"]]);
    const sheet = strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);

    expect(sheet).toContain("&lt;b&gt;&amp;&lt;/b&gt;");
    // A cell starting with "=" must be text, never an <f> formula element.
    expect(sheet).toContain("=1+1");
    expect(sheet).not.toContain("<f>");
  });
});
