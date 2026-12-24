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
  return invoiceDocument(new Request(url, { headers: request.headers }));
}
