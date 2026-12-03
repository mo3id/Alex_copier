export interface DepartmentJobTitleRow {
  id: string;
  title: string;
  code?: string;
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
  const seen = new Set<string>();
  return titles.filter((job) => {
    const key = job.title.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
