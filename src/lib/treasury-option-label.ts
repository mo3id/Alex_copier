/**
 * How a treasury reads in a picker.
 *
 * A voucher must sit on a treasury of its own company, and the group treasury
 * carries no company at all. The accountant has to see which is which before
 * choosing, so every picker labels a treasury with its owner.
 */
export function treasuryOptionLabel(
  treasury: { name: string; companyId?: string | null },
  companyNameById?: Map<string, string> | Record<string, string>,
): string {
  if (!treasury.companyId) return `${treasury.name} — كل الشركات`;
  const lookup = companyNameById instanceof Map
    ? companyNameById.get(treasury.companyId)
    : companyNameById?.[treasury.companyId];
  return lookup ? `${treasury.name} — ${lookup}` : treasury.name;
}

/** The refusal an accountant sees before the server even answers. */
export function treasuryCompanyMismatchMessage(input: {
  treasuryName: string;
  treasuryCompanyName: string | null;
  movementCompanyName: string | null;
}): string {
  const owner = input.treasuryCompanyName ?? "شركة تانية";
  const movement = input.movementCompanyName ?? "شركة تانية";
  return `الخزينة «${input.treasuryName}» تتبع «${owner}»، والحركة متسجلة على «${movement}». اختار خزينة الشركة الصح أو غيّر الشركة.`;
}
