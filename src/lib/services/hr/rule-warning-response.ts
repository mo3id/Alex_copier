import { NextResponse } from "next/server";
import { RULE_WARNING_CODE, RuleWarningError } from "./rule-warning";

/** 409 body the UI turns into a yellow "continue anyway" warning. */
export function ruleWarningResponse(error: unknown): NextResponse | null {
  if (!(error instanceof RuleWarningError)) return null;
  return NextResponse.json(
    {
      error: error.warnings.join(" | "),
      code: RULE_WARNING_CODE,
      warnings: error.warnings,
      canOverride: true,
    },
    { status: 409 },
  );
}
