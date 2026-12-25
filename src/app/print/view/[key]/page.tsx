"use client";

import { useEffect, useState } from "react";

/**
 * A printed sheet as a real page.
 *
 * Screens that build their document in the browser (the journal, payroll, the
 * reports) used to open it as a blob:, which has no address to reopen, bookmark
 * or send. The HTML is left in sessionStorage by printHtmlDocument and served
 * here under an ordinary path, so the tab behaves like every other print page:
 * it prints itself, and ?preview=1 shows it without the dialog.
 */
export default function PrintViewPage({ params }: { params: Promise<{ key: string }> }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { key } = await params;
      if (cancelled) return;
      const html = (() => {
        try {
          return window.sessionStorage.getItem(key);
        } catch {
          return null;
        }
      })();
      if (!html) {
        setMessage("انتهت صلاحية مستند الطباعة — اطبع تاني من الشاشة.");
        return;
      }
      const preview = new URLSearchParams(window.location.search).get("preview") === "1";
      const printable = preview || !html.includes("</body>")
        ? html
        : html.replace("</body>", "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script></body>");
      document.open();
      document.write(printable);
      document.close();
    })();
    return () => {
      cancelled = true;
    };
  }, [params]);

  if (!message) return null;
  return <p style={{ fontFamily: "system-ui, sans-serif", padding: "24px" }}>{message}</p>;
}
