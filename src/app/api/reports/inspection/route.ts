import { withApiErrors } from "@/lib/api-errors";
import { loadMachinesNeedingInspection, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  // The company selector has to reach the query.
  const companyId = new URL(request.url).searchParams.get("companyId");
  return reportResponse(() => loadMachinesNeedingInspection(companyId), { companyId });
}

export const GET = withApiErrors(GET__raw);
