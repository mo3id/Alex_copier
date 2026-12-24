import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every field a person types into has a label tied to it.
 *
 * The employee form's name field had a label above it that was not associated
 * with the input, so the field could not be found by its name — by a screen
 * reader, by a test, or by anyone who relies on the label rather than the
 * position. Momen's rule is that labels stay plain and clear because the
 * accountants are older and read them.
 *
 * A label written directly above its field must carry `htmlFor`, and the field
 * must carry the matching `id`. This walks every form component and fails on a
 * field that lost it.
 */

function tsxFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) tsxFiles(path, found);
    else if (entry.endsWith(".tsx")) found.push(path);
  }
  return found;
}

/** A label written immediately above a field, without the association. */
function unassociated(source: string): number {
  const lines = source.split("\n");
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.includes("<label") || !line.includes("</label>")) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j += 1;
    if (j >= lines.length) continue;
    if (!/^\s*<(input|select|textarea)\b/.test(lines[j])) continue;
    // The element may carry its attributes over several lines.
    const tag = lines.slice(j, j + 10).join("\n");
    if (!line.includes("htmlFor")) count += 1;
    else if (!/\bid=/.test(tag)) count += 1;
  }
  return count;
}

describe("a label above a field belongs to that field", () => {
  it("no form field is left without its label", () => {
    const offenders = [...tsxFiles("src/app"), ...tsxFiles("src/components")]
      .map((path) => ({ path, count: unassociated(readFileSync(path, "utf8")) }))
      .filter((entry) => entry.count > 0)
      .map((entry) => `${entry.path} (${entry.count})`);
    expect(offenders).toEqual([]);
  });

  it("the shared pickers take their name from the label on screen", () => {
    // A picker is a div with role="button", which no htmlFor can name; it takes
    // its name from the label element by id, so the name is the text above it.
    const picker = readFileSync("src/components/SearchableSelect.tsx", "utf8");
    expect(picker).toContain("aria-labelledby={labelledBy}");
    expect(picker).toContain("aria-label={labelledBy ? undefined : ariaLabel}");

    const wrapper = readFileSync("src/components/SelectWithAdd.tsx", "utf8");
    expect(wrapper).toContain("<label id={labelId} htmlFor={fieldId}");
    expect(wrapper).toContain("labelledBy={label && !hideLabel ? labelId : undefined}");
    expect(wrapper).toContain("id={fieldId}");
  });

  it("a long product name stays readable in the picker", () => {
    // The line's product was cut to «حبر كيوسيرا 200جرام اح…» with no way to
    // read the rest, so an accountant could not tell which item was on the line.
    const picker = readFileSync("src/components/SearchableSelect.tsx", "utf8");
    expect(picker).toContain("line-clamp-2");
    expect(picker).toContain("title={selected ? selected.label : undefined}");
    expect(picker).not.toContain("flex-1 truncate text-start");
  });

  it("the calendar button reads as a control", () => {
    const field = readFileSync("src/components/DateField.tsx", "utf8");
    expect(field).toContain("border-slate-200 bg-white text-slate-600");
    expect(field).toContain("hover:bg-slate-100 hover:text-slate-900");
  });

  it("the employee form's name field is labelled by its own name", () => {
    const page = readFileSync("src/app/(dashboard)/hr/employees/page.tsx", "utf8");
    expect(page).toMatch(/htmlFor="labelFullName"[\s\S]{0,400}?<input id="labelFullName"/);
    expect(page).toMatch(/htmlFor="labelFullNameAr"[\s\S]{0,400}?<input id="labelFullNameAr"/);
  });
});
