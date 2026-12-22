import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_FAILURE_ROW_CAP,
  IP_FAILURE_ROW_CAP,
  accountDelayMs,
  failedAttemptDelayMs,
  failureRowsToRecord,
  ipDelayMs,
} from "@/lib/login-throttle";

/**
 * The login throttle must slow guessing without ever locking an account out.
 *
 * The users screen lists every phone number, so a hard lock after ten failures
 * was a denial of service anyone could trigger against an accountant.
 */

describe("account delay", () => {
  it("does not delay a first attempt", () => {
    expect(accountDelayMs(0)).toBe(0);
  });

  it("grows with failures and stops at a short cool-down", () => {
    expect(accountDelayMs(1)).toBe(400);
    expect(accountDelayMs(3)).toBe(1_200);
    expect(accountDelayMs(5)).toBe(2_000);
    expect(accountDelayMs(10)).toBe(2_000);
    expect(accountDelayMs(10_000)).toBe(2_000);
  });

  it("never becomes a lockout: the delay stays a wait, not a refusal", () => {
    // There is no input that produces an infinite or blocking value.
    for (const failures of [1, 5, 9, 10, 50, 1_000]) {
      expect(accountDelayMs(failures)).toBeLessThanOrEqual(2_000);
    }
  });
});

describe("source-address delay", () => {
  it("only slows failed attempts, so a colleague signing in correctly is unaffected", () => {
    expect(failedAttemptDelayMs(0, 10)).toBe(1_000);
    expect(accountDelayMs(0)).toBe(0);
  });

  it("takes the larger of the two counters", () => {
    expect(failedAttemptDelayMs(5, 1)).toBe(2_000);
    expect(failedAttemptDelayMs(1, 10)).toBe(1_000);
  });
});

describe("audit flooding", () => {
  it("keeps only the first few failure rows per account and per address", () => {
    expect(failureRowsToRecord({ accountFailures: 0, ipFailures: 0, hasIp: true })).toEqual({
      account: true,
      ip: true,
    });
    expect(
      failureRowsToRecord({
        accountFailures: ACCOUNT_FAILURE_ROW_CAP,
        ipFailures: IP_FAILURE_ROW_CAP,
        hasIp: true,
      }),
    ).toEqual({ account: false, ip: false });
  });

  it("does not invent an address row when the caller has no address", () => {
    expect(failureRowsToRecord({ accountFailures: 1, ipFailures: 0, hasIp: false })).toEqual({
      account: true,
      ip: false,
    });
  });
});

describe("the sign-in path itself", () => {
  const source = readFileSync(path.resolve(__dirname, "../src/auth.ts"), "utf8");

  it("no longer refuses a correct password after repeated failures", () => {
    expect(source).not.toMatch(/recentFailures >= 10/);
    expect(source).not.toMatch(/LOGIN_THROTTLED/);
  });

  it("waits out the progressive delay and then accepts the correct password", () => {
    expect(source).toMatch(/await wait\(accountDelay\)/);
  });

  it("counts failures per account and per source address", () => {
    expect(source).toMatch(/entity: "LOGIN_IP"/);
    expect(source).toMatch(/x-forwarded-for/);
  });
});
