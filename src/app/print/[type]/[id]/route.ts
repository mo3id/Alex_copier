import { GET as invoiceDocument } from "@/app/api/invoices/route";

/**
 * A printed document as its own page.
 *
 * The print button used to build the sheet inside a hidden, sandboxed iframe and
 * call print() on it; Chrome's preview came out blank. This serves the very same
 * document the API builds — same template, same numbers — as a normal page, so
 * the browser prints a tab that really has the invoice in it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ type: string; id: string }> }) {
  const { type, id } = await params;
  const url = new URL(request.url);
  url.pathname = "/api/invoices";
  url.searchParams.set("type", type);
  url.searchParams.set("id", id);
  const response = await invoiceDocument(new Request(url, { headers: request.headers }));
  // A print page prints itself: the button opens the document, and the person
  // gets the print dialog without hunting for it.
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) return response;
  const html = await response.text();
  if (url.searchParams.get("preview") === "1") {
    // Same sheet, no print dialog: a reviewer can read the HTML and the numbers.
    return new Response(html, {
      headers: { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  }
  const withPrint = html.includes("</body>")
    ? html.replace("</body>", "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script></body>")
    : `${html}<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script>`;
  return new Response(withPrint, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
