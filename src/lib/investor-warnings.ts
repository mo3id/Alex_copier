/**
 * An investor with no agreed monthly profit is allowed (capital only), but gets
 * no share of any distribution: the distribution splits profit by monthly
 * profit, so a zero row is never eligible.
 */
export function zeroMonthlyProfitWarning() {
  return {
    code: "ZERO_MONTHLY_PROFIT",
    message: "الربح الشهري 0: المستثمر مسجل لكن مش هياخد أي حصة من توزيع الأرباح لحد ما تحدد له ربح شهري أكبر من صفر.",
  };
}
