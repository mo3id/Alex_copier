/** An expense voucher as its own printable page (the browser opens the tab). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";
  const target = new URL(`/api/expenses/${encodeURIComponent(id)}/print`, url.origin);
  target.searchParams.set("lang", lang);
  const response = await fetch(target);
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("تعذر تجهيز مستند الطباعة.", { status: response.status || 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const html = await response.text();
  // ?preview=1 serves the same sheet without the print dialog: a reviewer reads
  // the HTML and the numbers without a modal covering the page.
  const preview = new URL(request.url).searchParams.get("preview") === "1";
  const script = preview ? "" : "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script>";
  const withPrint = html.includes("</body>") ? html.replace("</body>", `${script}</body>`) : `${html}${script}`;
  return new Response(withPrint, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
