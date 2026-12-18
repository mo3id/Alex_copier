/**
 * Employee codes: `EMP-NNN`, one shape, everywhere.
 *
 * Two problems lived here. Legacy rows carry Arabic-Indic digits ("٤٠"), which
 * the ASCII-only suffix regex could not see, so the "next code" calculation
 * walked past them and could hand out a code that already existed. And a typed
 * code was accepted in any shape at all, so "٤٠" was saved next to "EMP-042"
 * and the list read as two different numbering systems.
 *
 * Both are handled by normalising the digits first and validating the shape
 * second.
 */

/** Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits → ASCII. */
export function normalizeDigits(raw: string): string {
  return raw.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (char) => {
    const code = char.charCodeAt(0);
    const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - base);
  });
}

/**
 * `EMP-` followed by at least three digits, or the legacy department shape
 * `EMP-ACC-001`. Case-insensitive, digits normalised.
 *
 * The legacy shape is accepted because a row that already carries it has to be
 * saveable again: re-entering a deleted employee, or editing one that predates
 * this rule, otherwise fails with "the code must look like EMP-001" for a code
 * the system itself issued.
 */
export function isValidEmployeeCode(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /^EMP-(?:\d{3,}|[A-Z]{2,6}-\d{3,})$/i.test(normalizeDigits(String(raw).trim()));
}

/**
 * The numeric suffix of a code, legacy shapes included ("EMP-DEPT-004", "٤٠").
 * Returns null when the code carries no usable number.
 */
export function employeeCodeSuffix(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const normalized = normalizeDigits(String(raw).trim());
  const match = /(\d+)\s*$/.exec(normalized);
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : null;
}

/**
 * Generates the next sequential employee code in `EMP-NNN` format.
 * Scans all existing codes (including legacy `EMP-DEPT-NNN` codes and codes
 * typed with Arabic-Indic digits) and increments past the highest numeric
 * suffix so new codes never collide.
 */
export function nextEmployeeCode(existingCodes: Array<string | null | undefined>): string {
  let maxNum = 0;
  for (const raw of existingCodes) {
    const value = employeeCodeSuffix(raw);
    if (value !== null && value > maxNum) maxNum = value;
  }
  return `EMP-${String(maxNum + 1).padStart(3, "0")}`;
}
