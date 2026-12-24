import { withApiErrors } from "@/lib/api-errors";
import { loadStockWithoutValue, reportResponse } from "@/lib/reports";

async function GET__raw(request: Request) {
  const companyId = new URL(request.url).searchParams.get("companyId");
  return reportResponse(() => loadStockWithoutValue(companyId), { companyId });
}

export const GET = withApiErrors(GET__raw);
