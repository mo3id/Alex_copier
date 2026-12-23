"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n/context";
import { useToast } from "@/components/UIProvider";
import { printVoucherDocument, type VoucherDocumentSize } from "@/lib/print-document";
import { FileText, Printer, Receipt } from "lucide-react";

const SIZES: { size: VoucherDocumentSize; labelAr: string; labelEn: string; icon: typeof FileText }[] = [
  { size: "a4", labelAr: "إذن A4", labelEn: "A4 voucher", icon: FileText },
  { size: "receipt", labelAr: "إيصال 80mm", labelEn: "80mm receipt", icon: Receipt },
];

/**
 * The print control for one treasury voucher.
 *
 * Two documents, one voucher: A4 for the file, an 80mm roll for the counter.
 * The document itself is rendered by the server (see /api/treasury/vouchers/
 * [id]/print), so the paper never carries the screen.
 */
export default function VoucherPrintMenu({
  voucherId,
  label,
  compact = false,
}: {
  voucherId: string;
  label?: string;
  compact?: boolean;
}) {
  const { locale, t, dir } = useI18n();
  const toast = useToast();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    menu.current?.querySelector("button")?.focus({ preventScroll: true });
    const dismiss = () => setPos(null);
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target) && !toggle.current?.contains(e.target)) dismiss();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismiss();
        toggle.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [pos]);

  const print = async (size: VoucherDocumentSize) => {
    setPos(null);
    setBusy(true);
    try {
      await printVoucherDocument(voucherId, size, locale, label || t("ui.printTheVoucher"));
    } catch {
      toast.error(locale === "en" ? "Could not prepare the voucher for printing." : "تعذر تجهيز الإذن للطباعة. أعد المحاولة.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="inline-block" onClick={(e) => e.stopPropagation()}>
      <button
        ref={toggle}
        type="button"
        title={t("ui.printTheVoucher")}
        aria-label={t("ui.printTheVoucher")}
        aria-haspopup="menu"
        aria-expanded={!!pos}
        disabled={busy}
        onClick={(e) => {
          if (pos) {
            setPos(null);
            return;
          }
          const box = e.currentTarget.getBoundingClientRect();
          const width = 168;
          const left = dir === "rtl" ? box.right - width : box.left;
          setPos({
            left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
            top: box.bottom + 105 < window.innerHeight ? box.bottom + 4 : Math.max(8, box.top - 104),
          });
        }}
        className={
          compact
            ? "inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            : "inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100 disabled:opacity-50"
        }
      >
        <Printer size={compact ? 11 : 13} />
        {!compact && t("ui.print")}
      </button>
      {pos &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            dir={dir}
            style={{ position: "fixed", left: pos.left, top: pos.top, width: 168 }}
            className="z-[80] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg"
          >
            {SIZES.map((entry) => (
              <button
                key={entry.size}
                type="button"
                role="menuitem"
                onClick={() => void print(entry.size)}
                className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs text-gray-700 hover:bg-gray-50"
              >
                <entry.icon size={14} />
                {locale === "en" ? entry.labelEn : entry.labelAr}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
