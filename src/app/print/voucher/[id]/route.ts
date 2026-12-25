/**
 * A treasury voucher as its own page.
 *
 * The print control used to fetch the document and print it through a hidden
 * iframe; the preview came out blank. The browser opens this page itself, so
 * the tab always has the voucher in it and nothing in the page can fail.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "receipt" ? "receipt" : "a4";
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";
  const target = new URL(`/api/treasury/vouchers/${encodeURIComponent(id)}/print`, url.origin);
  target.searchParams.set("size", format);
  target.searchParams.set("lang", lang);
  return servePrintable(new Request(target, { headers: request.headers }));
}

async function servePrintable(target: Request): Promise<Response> {
  const response = await fetch(target);
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("تعذر تجهيز مستند الطباعة.", { status: response.status || 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const html = await response.text();
  // ?preview=1 serves the same sheet without the print dialog: a reviewer reads
  // the HTML and the numbers without a modal covering the page.
  const preview = new URL(target.url).searchParams.get("preview") === "1";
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
