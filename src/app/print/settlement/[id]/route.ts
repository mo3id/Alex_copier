/**
 * A settlement as its own page.
 *
 * Same pattern as the cash voucher: the browser opens this page itself, so the
 * tab always has the document in it. ?preview=1 serves the sheet without the
 * print dialog.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const size = url.searchParams.get("format") === "receipt" ? "receipt" : "a4";
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";
  const target = new URL(`/api/settlements/${encodeURIComponent(id)}/print`, url.origin);
  target.searchParams.set("size", size);
  target.searchParams.set("lang", lang);
  return servePrintable(target);
}

async function servePrintable(target: URL): Promise<Response> {
  const response = await fetch(target, { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("تعذر تجهيز مستند الطباعة.", { status: response.status || 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const html = await response.text();
  const preview = target.searchParams.get("preview") === "1";
  const script = preview ? "" : "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script>";
  const withPrint = html.includes("</body>") ? html.replace("</body>", `${script}</body>`) : `${html}${script}`;
  return new Response(withPrint, {
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
  });
}
