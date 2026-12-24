import { withApiErrors } from "@/lib/api-errors";
import { loadExpiringWarranties, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query.
  const companyId = new URL(request.url).searchParams.get("companyId");
  return reportResponse(() => loadExpiringWarranties(60, companyId), { companyId });
}

export const GET = withApiErrors(GET__raw);
