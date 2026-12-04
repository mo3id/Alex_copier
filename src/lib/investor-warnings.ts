/** A 0% investor is allowed (capital only), but gets no share of profit. */
export function zeroOwnershipWarning() {
  return {
    code: "ZERO_OWNERSHIP",
    message: "نسبة الملكية 0%: المستثمر مسجل لكن مش هياخد أي أرباح شهرية لحد ما تحدد له نسبة.",
  };
}
