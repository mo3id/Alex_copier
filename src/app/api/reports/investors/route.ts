import { withApiErrors } from "@/lib/api-errors";
import { loadInvestorDistribution, reportDateRange, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query.
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  // The period reaches the query, so changing the dates changes what the
  // database is asked for instead of filtering a page already loaded.
  const window = reportDateRange(searchParams);
  return reportResponse(() => loadInvestorDistribution(companyId, window), { companyId });
}

export const GET = withApiErrors(GET__raw);
