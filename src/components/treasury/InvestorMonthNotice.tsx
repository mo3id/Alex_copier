"use client";

import { AlertTriangle } from "lucide-react";
import { treasuryMoneyFormatter as moneyFormatter } from "@/components/reports/format";
import type { PartyBalanceMonth } from "@/lib/treasury-party-balance";
import { investorMonthPosition } from "@/lib/investor-month";
import { useI18n } from "@/i18n/context";

/**
 * The investor's position inside a payment voucher: the fixed amount due for this
 * month, what is still owed from earlier months, the total owed, and what is left
 * after the amount being typed. Nothing is reset at month end, so the carried
 * figure is what makes the total right. Paying above the total is allowed, but
 * the form says so before saving, because the excess becomes an advance.
 */
export default function InvestorMonthNotice({
  monthly,
  amount,
  voucherType,
}: {
  monthly?: PartyBalanceMonth | null;
  amount: string;
  voucherType: string;
}) {
  const { t, locale } = useI18n();
  if (!monthly) return null;

  const typed = Number(amount);
  const safeTyped = Number.isFinite(typed) && typed > 0 ? typed : 0;
  const position = investorMonthPosition(
    monthly.entitlement,
    monthly.carriedOver,
    monthly.paid,
    safeTyped,
  );
  const exceeds = voucherType === "PAYMENT" && safeTyped > 0 && position.exceeds;

  return (
    <div className="rounded-xl border border-sky-200 bg-white p-3 text-xs text-slate-800">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span>
          {t("ui.monthEntitlement")} ({monthly.label}):{" "}
          <b>{moneyFormatter(position.entitlement, locale)}</b>
        </span>
        <span>
          {t("ui.monthCarriedOver")}:{" "}
          <b className={position.carriedOver > 0 ? "text-amber-700" : undefined}>
            {moneyFormatter(position.carriedOver, locale)}
          </b>
        </span>
        <span>
          {t("ui.monthTotalDue")}: <b className="text-sky-800">{moneyFormatter(position.totalDue, locale)}</b>
        </span>
        <span>
          {t("ui.monthPaid")}: <b>{moneyFormatter(position.paid, locale)}</b>
        </span>
        {voucherType === "PAYMENT" && safeTyped > 0 && (
          <span>
            {t("ui.afterThisPayment")}:{" "}
            <b className={position.remainingAfter >= 0 ? "text-emerald-700" : "text-rose-700"}>
              {moneyFormatter(position.remainingAfter, locale)}
            </b>
          </span>
        )}
      </div>
      {exceeds && (
        <p
          role="alert"
          className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] font-semibold leading-5 text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{t("ui.paymentAboveMonthRemaining", { p1: moneyFormatter(Math.abs(position.remainingAfter), locale) })}</span>
        </p>
      )}
    </div>
  );
}
