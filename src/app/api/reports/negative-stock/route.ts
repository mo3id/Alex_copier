import { withApiErrors } from "@/lib/api-errors";
import { loadNegativeStock, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query: this report used to return
  // every company's shortages no matter which company was chosen.
  const companyId = new URL(request.url).searchParams.get("companyId");
  return reportResponse(() => loadNegativeStock(companyId), { companyId });
}

export const GET = withApiErrors(GET__raw);
