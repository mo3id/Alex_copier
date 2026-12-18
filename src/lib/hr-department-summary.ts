export interface DepartmentJobTitleRow {
  id: string;
  title: string;
  code?: string | null;
  _count?: { Employees?: number };
}

export function summarizeDepartmentEmployeeCounts(
  departmentCounts: number[],
  noDepartmentCount: number,
): { assigned: number; unassigned: number; total: number } {
  const assigned = departmentCounts.reduce((sum, count) => sum + Math.max(0, Number(count) || 0), 0);
  const unassigned = Math.max(0, Number(noDepartmentCount) || 0);
  return { assigned, unassigned, total: assigned + unassigned };
}

export function dedupeJobTitles<T extends DepartmentJobTitleRow>(titles: T[]): T[] {
  // Repeated names (the same title in several companies) collapse to one row,
  // but their employee counts are added so the total still matches the
  // employees page.
  const byKey = new Map<string, T>();
  for (const job of titles) {
    const key = job.title.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (!key) continue;
    const first = byKey.get(key);
    if (!first) {
      byKey.set(key, { ...job, _count: { ...job._count, Employees: job._count?.Employees ?? 0 } });
    } else {
      first._count = { ...first._count, Employees: (first._count?.Employees ?? 0) + (job._count?.Employees ?? 0) };
    }
  }
  return [...byKey.values()];
}
