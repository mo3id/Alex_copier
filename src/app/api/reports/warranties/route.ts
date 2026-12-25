import { withApiErrors } from "@/lib/api-errors";
import { loadExpiringWarranties, reportDateRange, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query.
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  // The period the screen asks for reaches the query, so changing the dates
  // changes what the database is asked for — not what a loaded array is filtered to.
  const window = reportDateRange(searchParams);
  return reportResponse(() => loadExpiringWarranties(60, companyId, window), { companyId });
}

export const GET = withApiErrors(GET__raw);
