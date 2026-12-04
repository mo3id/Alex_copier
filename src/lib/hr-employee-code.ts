/**
 * Generates the next sequential employee code in `EMP-NNN` format.
 * Scans all existing codes (including legacy `EMP-DEPT-NNN` codes) and
 * increments past the highest numeric suffix so new codes never collide.
 */
export function nextEmployeeCode(existingCodes: Array<string | null | undefined>): string {
  let maxNum = 0;
  for (const raw of existingCodes) {
    if (!raw) continue;
    const match = /(\d+)\s*$/.exec(raw.trim());
    if (!match) continue;
    const n = Number.parseInt(match[1], 10);
    if (Number.isFinite(n) && n > maxNum) {
      maxNum = n;
    }
  }
  return `EMP-${String(maxNum + 1).padStart(3, "0")}`;
}
