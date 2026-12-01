/**
 * Soft business rules.
 *
 * A broken business rule (advance above the salary cap, another advance in the
 * same month, inactive employee ...) must not block the user. The server
 * answers 409 + RULE_WARNING with the list of messages, the UI shows a yellow
 * warning with a "continue anyway" button, and the retry carries `force: true`.
 * When forced, the override is written into the record's reason text so it
 * stays auditable (no schema change needed).
 */
export const RULE_WARNING_CODE = "RULE_WARNING";

export class RuleWarningError extends Error {
  readonly code = RULE_WARNING_CODE;
  readonly warnings: string[];
  constructor(warnings: string[]) {
    super(warnings.join(" | "));
    this.name = "RuleWarningError";
    this.warnings = warnings;
  }
}

/** Throws RuleWarningError when there are warnings and the caller did not force. */
export function assertOrOverride(warnings: string[], force?: boolean): void {
  if (warnings.length > 0 && !force) throw new RuleWarningError(warnings);
}

/** Appends an audit note to a free-text reason when rules were overridden. */
export function withOverrideNote(reason: string | null | undefined, warnings: string[]): string {
  const base = (reason ?? "").trim();
  if (warnings.length === 0) return base;
  const note = `[تم تجاوز تحذير: ${warnings.join(" / ")}]`;
  return base ? `${base} ${note}` : note;
}
