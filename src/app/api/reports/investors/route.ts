import { withApiErrors } from "@/lib/api-errors";
import { loadInvestorDistribution, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query.
  const companyId = new URL(request.url).searchParams.get("companyId");
  return reportResponse(() => loadInvestorDistribution(companyId), { companyId });
}

export const GET = withApiErrors(GET__raw);
