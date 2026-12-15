import { describe, expect, it } from "vitest";
import { formatEgyptDateTimeISO } from "@/lib/datetime";
import { employeeStatusLabel, leaveStatusLabel } from "@/lib/hr-labels";

import { EmploymentStatus, LeaveStatus } from "@/generated/prisma/enums";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

const key = (value: string) => value;

describe("export formatting", () => {
  it("uses the same translation keys as the HR badges", () => {
    expect(employeeStatusLabel(key, "ON_LEAVE")).toBe("hr.employees.badgeOnLeave");
    expect(leaveStatusLabel(key, "APPROVED")).toBe("hr.leaves.badgeApproved");
  });

  it("retains Cairo calendar date and minutes at the UTC day boundary", () => {
    expect(formatEgyptDateTimeISO("2026-12-04T22:45:00Z")).toBe("2026-12-05T00:45");
    expect(formatEgyptDateTimeISO("invalid")).toBe("");
  });
});

const statusSets = [
  { name: "employment", statuses: Object.values(EmploymentStatus), label: employeeStatusLabel },
  { name: "leave", statuses: Object.values(LeaveStatus), label: leaveStatusLabel },
];

it.each(statusSets)("translates every $name enum member in both languages with its own badge", ({ statuses, label }) => {
  for (const dictionary of [ar, en]) {
    const translate = (path: string) => {
      const value = path.split(".").reduce<unknown>((node, part) =>
        node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined, dictionary);
      return typeof value === "string" ? value : path;
    };
    const seen = new Set<string>();
    for (const status of statuses) {
      const translationKey = label(key, status);
      expect(translationKey).toMatch(/^hr\.(employees|leaves)\.badge/);
      expect(seen.has(translationKey)).toBe(false);
      seen.add(translationKey);
      const translated = label(translate, status);
      expect(translated.trim()).not.toBe("");
      expect(translated).not.toBe(translationKey);
      expect(translated).not.toBe(status);
    }
  }
});

it("does not mislabel unknown employment status as terminated", () => {
  expect(employeeStatusLabel(key, "UNKNOWN")).toBe("common.unknownStatus");
  expect(employeeStatusLabel(key, "RESIGNED")).toBe("hr.employees.badgeResigned");
  expect(leaveStatusLabel(key, "CANCELLED")).toBe("hr.leaves.badgeCancelled");
});
