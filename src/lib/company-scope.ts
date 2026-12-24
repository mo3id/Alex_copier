/**
 * Company scoping rules shared by every module that acts on a company.
 *
 * Two different questions live here, and they must not be mixed:
 *
 * 1. Operational scope — who may post into a company, read its HR, edit its
 *    record. A user tied to a company (`User.companyId`) works in that company
 *    only; the general manager, or a user with no home company, works across
 *    the group. See `canActOnCompany` / `companyScopeFilter` /
 *    `resolveCompanyId`.
 *
 * 2. Report scope — which companies' financial reports a user may open. This is
 *    the per-user grant edited on the roles screen (`UserCompanyAccess`). The
 *    rows are authoritative when present, so the general manager can also take
 *    a company away; with no rows the user falls back to their home company, or
 *    to every company when they have none. See `reportCompanyIds` /
 *    `canViewCompanyReport`.
 *
 * Keeping them apart matters: widening the report scope must never widen the
 * operational one, or an accountant granted a second company's report would
 * also start seeing that company's payroll and employees.
 */

export interface CompanyScopedActor {
  id: string;
  role?: string | null;
  companyId?: string | null;
  /** Explicit report grants (`UserCompanyAccess`) — empty when none are set. */
  companyAccessIds?: string[] | null;
}

/** Roles that work across every company of the group. */
const GROUP_LEVEL_ROLES = ["GENERAL_MANAGER", "ACCOUNTANT"];

/**
 * A group-level user: no company of their own, or the general manager.
 * The general manager owns the group, so a company they belong to is only
 * their home company — not a limit on where they may work.
 */
/**
 * Roles that work across the whole group. Separate from `isGroupLevelActor`,
 * which also answers true for any account with no company: a screen that has to
 * tell "authorised group-wide" apart from "company-scoped but no company set"
 * needs the role, not the company.
 */
export function isGroupLevelRole(role: string | null | undefined): boolean {
  return GROUP_LEVEL_ROLES.includes(role ?? "");
}

export function isGroupLevelActor(actor: CompanyScopedActor): boolean {
  // A role that is present decides, not the absence of a company: a restricted
  // role created without a company used to answer "group level" here and was
  // given every company — the emptiest setting was the widest access. An actor
  // carrying no role at all is the internal/system case and keeps the old
  // reading.
  const role = actor.role;
  if (role === undefined || role === null || role === "") return !actor.companyId;
  return isGroupLevelRole(role);
}

/** The scope value that matches no company at all. */
export const NO_COMPANY_SCOPE = "__no_company__";

/** True when the actor may read from or write to this company. */
export function canActOnCompany(
  actor: CompanyScopedActor,
  companyId: string | null | undefined
): boolean {
  // A record that names no company is not another company's record: it stays
  // reachable, or unowned rows become impossible to work on. What changed is the
  // company-specific case below: the role decides, not the empty company field.
  if (!companyId) return true;
  if (isGroupLevelActor(actor)) return true;
  return Boolean(actor.companyId) && actor.companyId === companyId;
}

/**
 * The company a list query is limited to. `null` means "every company" and
 * only a group-level user ever gets it; a company-scoped user is always
 * limited to their own company, whatever the request asked for.
 */
export function companyScopeFilter(
  actor: CompanyScopedActor,
  requested?: string | null
): string | null {
  if (!isGroupLevelActor(actor)) return actor.companyId ?? null;
  return requested || null;
}

/**
 * The company a write acts on. A company-scoped user always writes into
 * their own company, whatever the body asks for; a group-level user names
 * the company they work on and falls back to their own company.
 */
export function resolveCompanyId(
  actor: CompanyScopedActor,
  requested?: string | null
): string | null {
  if (!isGroupLevelActor(actor)) return actor.companyId ?? requested ?? null;
  return requested || actor.companyId || null;
}

// ───────────────────────────────────────────────────────────────────────────
// Financial-report scope (per-user grants)
// ───────────────────────────────────────────────────────────────────────────

/**
 * The companies whose financial reports this actor may open.
 *
 * `null` means "every company". Order of precedence:
 *   1. the general manager — always every company;
 *   2. explicit grants — exactly those companies (a grant can restrict);
 *   3. no grants but a home company — that company;
 *   4. no grants and no home company — every company (group-level user,
 *      the same access they had before grants existed).
 */
export function reportCompanyIds(actor: CompanyScopedActor): string[] | null {
  if (GROUP_LEVEL_ROLES.includes(actor.role ?? "")) return null;

  const granted = (actor.companyAccessIds ?? []).filter(
    (id): id is string => typeof id === "string" && id.length > 0
  );
  if (granted.length > 0) return Array.from(new Set(granted));

  // No grants and no home company: an account that has a role gets nothing —
  // the role check above already answered for the group-level ones. An actor
  // carrying no role at all is the internal case and keeps the old reading.
  if (!actor.companyId) return actor.role ? [] : null;
  return [actor.companyId];
}

/** True when the actor may open this company's financial report. */
export function canViewCompanyReport(
  actor: CompanyScopedActor,
  companyId: string | null | undefined
): boolean {
  // A record that belongs to no company is not another company's record. It
  // used to answer "no" for everyone, which left such a row impossible to
  // edit or delete even for the general manager — the guard said "this belongs
  // to another company" about a record that belongs to none. Unowned records
  // are for the roles that sit outside company scoping (the general manager and
  // the accountants); a company-scoped role is still kept out.
  if (!companyId) return isGroupLevelRole(actor.role ?? "");
  const ids = reportCompanyIds(actor);
  return ids === null || ids.includes(companyId);
}

// ───────────────────────────────────────────────────────────────────────────
// Multi-company Treasury scope (respects explicit UserCompanyAccess grants)
// ───────────────────────────────────────────────────────────────────────────

export function canAccessSharedTreasury(actor: CompanyScopedActor): boolean {
  if (isGroupLevelActor(actor)) return true;
  const granted = (actor.companyAccessIds ?? []).filter(
    (id): id is string => typeof id === "string" && id.length > 0
  );
  return new Set(granted).size > 1;
}

export function canActInTreasuryCompany(
  actor: CompanyScopedActor,
  companyId: string | null | undefined
): boolean {
  if (!companyId) return canAccessSharedTreasury(actor);
  if (isGroupLevelActor(actor)) return true;
  const granted = reportCompanyIds(actor);
  return granted === null || granted.includes(companyId);
}

export type TreasuryScopeResult =
  | { forbidden: true }
  | { forbidden: false; companyIds: string[] | null; singleCompanyId: string | null; includeShared: boolean };

/**
 * Resolves which companies an actor may list in Treasury endpoints.
 * - Group-level actor: `null` (all) or the single requested company.
 * - Multi-company granted actor (`UserCompanyAccess`): granted company IDs (or
 *   the requested one if granted, `403` otherwise) + shared group treasuries.
 * - Single-company actor with no explicit grants: always locked to `actor.companyId`.
 */
export function resolveTreasuryListScope(
  actor: CompanyScopedActor,
  requestedCompanyId?: string | null,
  includeSharedParam = false
): TreasuryScopeResult {
  // "all" is what the treasury screen sends when the reader sees every
  // company. Treating it as a company id made the list come back empty, which
  // is what blanked the cards and the totals.
  const requested = requestedCompanyId?.trim() || null;
  const req = requested && requested.toLowerCase() === "all" ? null : requested;

  if (isGroupLevelActor(actor)) {
    return {
      forbidden: false,
      companyIds: req ? [req] : null,
      singleCompanyId: req,
      includeShared: !req || includeSharedParam,
    };
  }

  const explicit = Array.from(
    new Set(
      (actor.companyAccessIds ?? []).filter(
        (id): id is string => typeof id === "string" && id.length > 0
      )
    )
  );

  if (explicit.length > 0) {
    if (req) {
      if (!explicit.includes(req)) {
        return { forbidden: true };
      }
      return {
        forbidden: false,
        companyIds: [req],
        singleCompanyId: req,
        includeShared: includeSharedParam,
      };
    }
    return {
      forbidden: false,
      companyIds: explicit,
      singleCompanyId: explicit.length === 1 ? explicit[0] : null,
      includeShared: explicit.length > 1 || includeSharedParam,
    };
  }

  const own = actor.companyId ?? null;
  return {
    forbidden: false,
    companyIds: own ? [own] : null,
    singleCompanyId: own,
    includeShared: includeSharedParam,
  };
}

/**
 * Resolves the target company for a single-company Treasury write or lookup
 * (party-options, voucher creation, transfer). Honors explicit `UserCompanyAccess`
 * grants when present while keeping single-company actors inside their company.
 */
export function resolveTreasuryTargetCompany(
  actor: CompanyScopedActor,
  requestedCompanyId?: string | null
): string | null {
  const req = requestedCompanyId?.trim() || null;
  if (isGroupLevelActor(actor)) {
    return req || actor.companyId || null;
  }
  const explicit = Array.from(
    new Set(
      (actor.companyAccessIds ?? []).filter(
        (id): id is string => typeof id === "string" && id.length > 0
      )
    )
  );
  if (explicit.length > 0) {
    if (req) return explicit.includes(req) ? req : req; // caller checks canActInTreasuryCompany
    return actor.companyId && explicit.includes(actor.companyId) ? actor.companyId : explicit[0];
  }
  return actor.companyId ?? req ?? null;
}

/**
 * Shared Prisma `where` clause for scoping `Machine` queries to a company.
 * Used by both `/api/machines` and `/api/dashboard` so machine counts match.
 */
export function machineCompanyWhere(scopeCompanyId: string | null) {
  if (!scopeCompanyId) return undefined;
  return {
    OR: [
      { product: { companyId: scopeCompanyId } },
      { history: { some: { companyId: scopeCompanyId } } },
      { contracts: { some: { contract: { companyId: scopeCompanyId } } } },
    ],
  };
}
