import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { checkEgyptPhone, isValidPhone, PHONE_ERROR_AR } from "@/lib/phone";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("رقم الموبايل المصري", () => {
  it("refuses what is not a number at all", () => {
    for (const value of ["abc", "12", "0101234567", "010123456789", "05012345678", "abc01012345678"]) {
      const result = checkEgyptPhone(value);
      expect(result.ok, value).toBe(false);
      if (!result.ok) expect(result.error).toBe(PHONE_ERROR_AR);
    }
  });

  it("takes a local number as it is written", () => {
    for (const value of ["01012345678", "01112345678", "01212345678", "01512345678", "010 1234 5678", "010-1234-5678"]) {
      const result = checkEgyptPhone(value);
      expect(result.ok, value).toBe(true);
      if (result.ok) expect(result.value).toBe(value.replace(/[\s-]/g, ""));
    }
  });

  it("brings a number written with the country code back to the local form", () => {
    for (const value of ["+201012345678", "+20 101 234 5678", "00201012345678", "201012345678"]) {
      const result = checkEgyptPhone(value);
      expect(result.ok, value).toBe(true);
      if (result.ok) expect(result.value).toBe("01012345678");
    }
  });

  it("an empty field is not an error: the caller decides if it is required", () => {
    for (const value of ["", "   ", null, undefined]) {
      const result = checkEgyptPhone(value);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value).toBe("");
    }
  });

  it("keeps the old yes/no helper honest", () => {
    expect(isValidPhone("01012345678")).toBe(true);
    expect(isValidPhone("abc")).toBe(false);
    expect(isValidPhone("")).toBe(false);
  });
});

describe("كل فورم فيه هاتف بيتحقق على السيرفر", () => {
  const routes = [
    "src/app/api/customers/route.ts",
    "src/app/api/customers/[id]/route.ts",
    "src/app/api/suppliers/route.ts",
    "src/app/api/suppliers/[id]/route.ts",
    "src/app/api/hr/employees/route.ts",
    "src/app/api/hr/employees/[id]/route.ts",
    "src/app/api/engineers/route.ts",
    "src/app/api/users/route.ts",
    "src/app/api/users/[id]/route.ts",
  ];
  for (const route of routes) {
    it(route, () => {
      const source = read(route);
      expect(source).toContain("checkEgyptPhone");
      expect(source).toContain("INVALID_PHONE");
    });
  }

  it("the customer, supplier and employee forms check the email too", () => {
    for (const route of [
      "src/app/api/customers/route.ts",
      "src/app/api/customers/[id]/route.ts",
      "src/app/api/suppliers/route.ts",
      "src/app/api/suppliers/[id]/route.ts",
      "src/app/api/hr/employees/route.ts",
      "src/app/api/hr/employees/[id]/route.ts",
    ]) {
      expect(read(route), route).toContain("isValidEmail");
    }
  });
});
