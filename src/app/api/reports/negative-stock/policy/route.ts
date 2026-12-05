import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { reportResponse } from "@/lib/reports";

/**
 * Whether selling beyond stock is blocked for at least one company. The
 * negative-stock report only explains "negative balances need the setting on"
 * while the setting is off. Read-only: never creates a settings row.
 */
async function GET__raw() {
  return reportResponse(async () => {
    const [companies, settings] = await Promise.all([
      prisma.company.findMany({ select: { id: true } }),
      prisma.inventorySetting.findMany({ select: { companyId: true, allowNegativeStock: true } }),
    ]);
    const allowed = new Set(settings.filter((s) => s.allowNegativeStock).map((s) => s.companyId));
    return { anyBlocking: companies.some((c) => !allowed.has(c.id)) };
  });
}

export const GET = withApiErrors(GET__raw);
