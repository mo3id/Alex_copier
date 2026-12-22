/**
 * Login throttle policy.
 *
 * The throttle exists to make guessing slow, never to lock an account. A
 * correct password is always accepted; failures only buy the attacker time.
 * The earlier rule — refuse everything after ten failures on a phone number —
 * was a denial of service: the users screen lists every number, so anyone could
 * lock an accountant out by typing ten wrong passwords.
 *
 * Failures are counted twice: per account, and per source address. The address
 * counter only slows failed attempts, so a colleague signing in correctly from
 * the same network is not delayed by somebody else's failures.
 */

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Rows kept in the audit log per window; the counters saturate here too. */
export const ACCOUNT_FAILURE_ROW_CAP = 5;
export const IP_FAILURE_ROW_CAP = 5;

const ACCOUNT_STEP_MS = 400;
const ACCOUNT_MAX_MS = 2_000;
const IP_STEP_MS = 100;
const IP_MAX_MS = 1_000;

/** Delay before a correct password is accepted after earlier failures. */
export function accountDelayMs(failures: number): number {
  if (!Number.isFinite(failures) || failures <= 0) return 0;
  return Math.min(ACCOUNT_MAX_MS, Math.floor(failures) * ACCOUNT_STEP_MS);
}

/** Extra delay added to a failed attempt when its source address has failed too. */
export function ipDelayMs(failures: number): number {
  if (!Number.isFinite(failures) || failures <= 0) return 0;
  return Math.min(IP_MAX_MS, Math.floor(failures) * IP_STEP_MS);
}

/** Total wait for a failed attempt: the account delay, raised by the address delay. */
export function failedAttemptDelayMs(accountFailures: number, ipFailures: number): number {
  return Math.max(accountDelayMs(accountFailures), ipDelayMs(ipFailures));
}

/** Which audit rows a failure should still write, so the log cannot be flooded. */
export function failureRowsToRecord(input: {
  accountFailures: number;
  ipFailures: number;
  hasIp: boolean;
}): { account: boolean; ip: boolean } {
  return {
    account: input.accountFailures < ACCOUNT_FAILURE_ROW_CAP,
    ip: input.hasIp && input.ipFailures < IP_FAILURE_ROW_CAP,
  };
}
