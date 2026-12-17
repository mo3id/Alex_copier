/**
 * Refuse a field the route does not know.
 *
 * POST /api/contracts accepted a field called `machineId`, ignored it, and
 * saved a contract with no machine attached: the caller believed the machine
 * was linked and nobody was told. A silently dropped field changes what the
 * record means, so the routes that carry money or links reject fields they do
 * not read, in Arabic, and suggest the field the caller probably meant.
 */

function distance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid: number[][] = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost);
    }
  }
  return grid[rows - 1][cols - 1];
}

/** The allowed field the caller most likely meant, or null. */
export function nearestField(unknown: string, allowed: readonly string[]): string | null {
  const lower = unknown.toLowerCase();
  let best: { field: string; score: number } | null = null;
  for (const field of allowed) {
    const candidate = field.toLowerCase();
    // A plural/singular slip (`machineId` for `machineIds`) is a distance of
    // one, and so is a typo; anything further is not a near miss.
    const score = distance(lower, candidate);
    if (score <= 2 && (!best || score < best.score)) best = { field, score };
  }
  return best?.field ?? null;
}

export interface UnknownFieldsResult {
  error: string;
  code: "UNKNOWN_FIELD";
  fields: string[];
}

/**
 * Returns a refusal when the body carries a field the route does not read, or
 * null when every field is known. `ignored` holds fields the caller may send
 * harmlessly (an id it echoes back, a display name it does not own).
 */
export function rejectUnknownFields(
  body: unknown,
  allowed: readonly string[],
  ignored: readonly string[] = [],
): UnknownFieldsResult | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const known = new Set([...allowed, ...ignored]);
  const unknown = Object.keys(body as Record<string, unknown>).filter((key) => !known.has(key));
  if (unknown.length === 0) return null;

  const named = unknown.map((field) => {
    const suggestion = nearestField(field, allowed);
    return suggestion ? `«${field}» (هل تقصد «${suggestion}»؟)` : `«${field}»`;
  });
  return {
    error:
      unknown.length === 1
        ? `الحقل ${named[0]} غير معروف في هذا الطلب، فلم يُحفظ شيء. راجع اسم الحقل وأعد المحاولة.`
        : `الحقول ${named.join("، ")} غير معروفة في هذا الطلب، فلم يُحفظ شيء. راجع أسماء الحقول وأعد المحاولة.`,
    code: "UNKNOWN_FIELD",
    fields: unknown,
  };
}
