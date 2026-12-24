import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { isSensitiveField } from "@/lib/audit-readability";

/**
 * The change log was sending a user row's passwordHash, tokenVersion and
 * displayPassword to the browser inside the raw before/after snapshots. The
 * User table is the only one with secrets, so every read of it in an API route
 * must name its columns, and no response may carry those columns at all.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

const API_FILES = walk(path.join(process.cwd(), "src/app/api"));
const SECRET_COLUMNS = [
  "passwordHash",
  "displayPassword",
  "tokenVersion",
  // A customer's statement link: the token is a way in, and its dates say when.
  "statementToken",
  "statementTokenCreatedAt",
  "statementTokenExpiresAt",
];

describe("مفيش أسرار في أي رد من الـAPI", () => {
  it("كل قراءة لجدول المستخدمين بتسمّي أعمدتها", () => {
    const offenders: string[] = [];
    for (const file of API_FILES) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (!/prisma\.user\.(findMany|findUnique|findFirst|create|update|upsert)\(/.test(line)) return;
        const call = lines.slice(index, index + 10).join("\n");
        if (!/\bselect:|\binclude:/.test(call)) offenders.push(`${path.relative(process.cwd(), file)}:${index + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("مفيش رد بيبعت صف مستخدم بـspread", () => {
    const offenders: string[] = [];
    for (const file of API_FILES) {
      const source = fs.readFileSync(file, "utf8");
      if (!source.includes("prisma.user.")) continue;
      // `...user` / `...created` inside a response, with no explicit strip.
      for (const match of source.matchAll(/NextResponse\.json\(\s*\{[^}]*\.\.\.(user|created|target|row)\b/gs)) {
        offenders.push(`${path.relative(process.cwd(), file)}: ${match[0].slice(0, 40)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("الأعمدة السرية مش بتتكتب في أي رد", () => {
    // One endpoint hands the password back on purpose: the reveal call the
    // managing roles use, which checks the role and is never cached.
    const REVEAL = path.join("users", "[id]", "password", "route.ts");
    const offenders: string[] = [];
    for (const file of API_FILES) {
      const relative = path.relative(path.join(process.cwd(), "src/app/api"), file);
      if (relative === REVEAL) continue;
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/NextResponse\.json\(([\s\S]{0,600}?)\)\s*[,;]/g)) {
        const body = match[1];
        for (const column of SECRET_COLUMNS) {
          if (new RegExp(`\\b${column}\\s*:`).test(body)) offenders.push(`${relative} → ${column}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("سجل التعديلات بيفصل الـsnapshots قبل ما يبعت", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/audit-log/route.ts"), "utf8");
    expect(route).toContain("const { before: _before, after: _after, ...rest } = row;");
    expect(route).toContain("...rest,");
    // The snapshots are where a customer's statement token lived, and they are
    // not part of the answer at all.
    expect(route).not.toMatch(/NextResponse\.json\(\s*readable[\s\S]{0,40}before/);
  });

  it("توكِن كشف الحساب وأعمدة المستخدم السرية كلهم بيتشالوا من الجملة", () => {
    for (const column of SECRET_COLUMNS) {
      expect(isSensitiveField(column), column).toBe(true);
    }
  });

  it("الحسابات مش بتتعدل من شركة تانية", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/accounts/[id]/route.ts"), "utf8");
    expect(route).toContain("canViewCompanyReport(actor as CompanyScopedActor, existing.companyId)");
    expect((route.match(/CROSS_COMPANY/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
