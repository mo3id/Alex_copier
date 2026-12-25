"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n/context";
import type { InvoicePrintType } from "@/lib/print-document";
import { ChevronDown, FileText, Printer, Receipt } from "lucide-react";

const FORMATS = [
  { format: "invoice", labelAr: "فاتورة A4", labelEn: "A4 Invoice" },
  { format: "receipt80", labelAr: "ريسيت 80mm", labelEn: "Receipt 80mm" },
  { format: "receipt58", labelAr: "ريسيت 58mm", labelEn: "Receipt 58mm" },
] as const;

export default function PrintMenu({ type, id }: { type: InvoicePrintType; id: string }) {
  const { locale, t, dir } = useI18n();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    // A menu that closes itself the instant it opens looks like a button that
    // does nothing. That is what happened in a wide table: clicking the trigger
    // scrolled the row to reveal it, the capture-phase scroll listener fired,
    // and the menu was gone before the pointer reached an item. A scroll in the
    // first moments after opening is the open's own doing, not the reader's.
    const openedAt = Date.now();
    const openedNear = () => Date.now() - openedAt < 400;
    const dismiss = () => setPos(null);
    const onScroll = (e: Event) => {
      if (openedNear()) return;
      if (e.target instanceof Node && menu.current?.contains(e.target)) return;
      dismiss();
    };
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
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [pos]);

  return (
    <div className="inline-block" onClick={(e) => e.stopPropagation()}>
      <button ref={toggle} type="button" title={t("common.print")} aria-label={t("common.print")} aria-haspopup="menu" aria-expanded={!!pos}
        onClick={(e) => {
          if (pos) { setPos(null); return; }
          const box = e.currentTarget.getBoundingClientRect();
          const width = 168;
          const left = dir === "rtl" ? box.right - width : box.left;
          setPos({ left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), top: box.bottom + 105 < window.innerHeight ? box.bottom + 4 : Math.max(8, box.top - 104) });
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2.5 py-2 text-xs font-medium text-green-700 hover:bg-green-100 disabled:opacity-50">
        <Printer size={14} />
        <span>{t("common.print")}</span>
        {/* A caret says the button opens a list of formats. Without it the
            control read as a plain print button, and the moment between the
            click and the list looked like a click that did nothing. */}
        <ChevronDown size={12} aria-hidden="true" className={pos ? "rotate-180 transition-transform" : "transition-transform"} />
      </button>
      {pos && createPortal(
        <div ref={menu} role="menu" dir={dir} style={pos} className="fixed z-[100] w-[168px] rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
          {FORMATS.map(({ format, labelAr, labelEn }) => (
            // A plain link, not a script: the browser opens the print page
            // itself, so there is no popup call to be blocked, dropped or
            // swallowed by a handler that never fires.
            <a
              key={format}
              role="menuitem"
              href={`/print/${type}/${encodeURIComponent(id)}?format=${format}&lang=${locale === "en" ? "en" : "ar"}&dir=${dir}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs font-medium hover:bg-green-50"
              // Closing the menu in the click handler unmounts the anchor before
              // the browser follows it, and the new tab lands on about:blank.
              // One tick later, and the navigation has already started.
              onClick={() => setTimeout(() => setPos(null), 0)}
            >
              {format === "invoice" ? <Printer size={14} /> : format === "receipt80" ? <Receipt size={14} /> : <FileText size={14} />}
              {locale === "en" ? labelEn : labelAr}
            </a>
          ))}
        </div>, document.body,
      )}
    </div>
  );
}
