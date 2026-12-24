import { withApiErrors } from "@/lib/api-errors";
import { loadCustomerSatisfaction, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query.
  const companyId = new URL(request.url).searchParams.get("companyId");
  return reportResponse(() => loadCustomerSatisfaction(companyId), { companyId });
}

export const GET = withApiErrors(GET__raw);
