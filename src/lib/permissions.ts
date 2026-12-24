export type Role =
  | "GENERAL_MANAGER"
  | "COMPANY_MANAGER"
  | "ACCOUNTANT"
  | "MAINTENANCE_MANAGER"
  | "WORKSHOP_MANAGER"
  | "ENGINEER"
  | "SALES_EMPLOYEE"
  | "HR_MANAGER"
  | "EMPLOYEE";

export type Page =
  | "dashboard"
  | "machines"
  | "customers"
  | "engineers"
  | "serviceRequests"
  | "contracts"
  | "purchases"
  | "sales"
  | "inventory"
  | "inventorySettings"
  | "warehouses"
  | "products"
  | "workshop"
  | "finance"
  | "treasury"
  | "companies"
  | "settlements"
  | "reports"
  | "settings"
  | "suppliers"
  | "investors"
  | "returns"
  | "tradeIns"
  | "workshopDaily"
  /** Copier tests (اختبارات العملاء) — recorded by the engineer on site. */
  | "copierTests"
  /** The change log — every create/update/delete with who did it and when. */
  | "auditLog"
  // Screens that used to borrow another page's permission, so the matrix could
  // not grant or withhold them: users and roles borrowed `settings`, the chart
  // of accounts and the journal borrowed `companies`, the two cash vouchers
  // borrowed `treasury`, and error reports were hard-coded admin-only.
  | "users"
  | "rolesPermissions"
  | "chartOfAccounts"
  | "journal"
  | "cashReceipt"
  | "cashPayment"
  | "errorReports"
  // HR pages
  | "hrDashboard"
  | "hrEmployees"
  | "hrAttendance"
  | "hrLeaves"
  | "hrPayroll"
  | "hrSettings"
  | "hrReports"
  | "hrSelfService";

/** Every page in the system. Shared by all full-access roles so they cannot drift. */
export const ALL_PAGES: Page[] = [
  "dashboard", "machines", "customers", "engineers",
  "serviceRequests", "contracts", "purchases", "sales",
  "inventory", "inventorySettings", "warehouses", "products", "workshop", "finance", "treasury", "companies",
  "settlements", "reports", "settings", "suppliers", "investors", "returns", "tradeIns", "workshopDaily",
  "copierTests",
  // These four were reachable by every full-access role before they had keys of
  // their own (through `companies` and `treasury`), so they stay here: giving
  // them a name must not take a screen away from a manager who has it today.
  "chartOfAccounts", "journal", "cashReceipt", "cashPayment",
  // `hrSelfService` is left out on purpose: no screen exists for it, and a
  // permission that opens nothing reads to a user as a broken page.
  "hrDashboard", "hrEmployees", "hrAttendance", "hrLeaves", "hrPayroll", "hrSettings", "hrReports",
];

/** Built-in roles seeded with every page and action. Only IRREDUCIBLE_ROLES bypass the matrix. */
export const FULL_ACCESS_ROLES: Role[] = [
  "GENERAL_MANAGER",
  "COMPANY_MANAGER",
  "ACCOUNTANT",
  "MAINTENANCE_MANAGER",
  "WORKSHOP_MANAGER",
];

export function isFullAccessRole(role: string | null | undefined): boolean {
  return !!role && (FULL_ACCESS_ROLES as string[]).includes(role);
}

/**
 * Roles whose permissions cannot be reduced: they bypass the matrix entirely.
 *
 * This used to be every role in FULL_ACCESS_ROLES, which meant the roles page
 * could not take a page away from editable roles such as maintenance manager
 * or workshop manager. The general manager, company manager and accountant
 * keep their existing protection. The other roles read the live matrix.
 */
export const IRREDUCIBLE_ROLES: Role[] = [
  "GENERAL_MANAGER",
  "ACCOUNTANT",
  "COMPANY_MANAGER",
];

/**
 * The two roles the permission matrix can never touch, whoever is editing.
 *
 * Momen's rule: the accountant runs the matrix and may hand out any other role's
 * powers, but he cannot trim the general manager's role or his own — that is how
 * the last admin locks everybody out, himself included. Every other built-in
 * role (company manager, sales, engineer…) is editable from the matrix.
 */
export function isMatrixLockedRole(role: string | null | undefined): boolean {
  return role === "GENERAL_MANAGER" || role === "ACCOUNTANT";
}

export function isIrreducibleRole(role: string | null | undefined): boolean {
  return !!role && (IRREDUCIBLE_ROLES as string[]).includes(role);
}

/**
 * Roles that run the whole book rather than one company: the general manager and
 * the accountant. The owner's rule is that the two differ in nothing — the
 * accountant creates users in any company and may hand out the top roles, while
 * every other role stays inside its own company.
 */
export const GROUP_LEVEL_ADMIN_ROLES: Role[] = [
  "GENERAL_MANAGER",
  "ACCOUNTANT",
];

export function isGroupLevelAdminRole(role: string | null | undefined): boolean {
  return !!role && (GROUP_LEVEL_ADMIN_ROLES as string[]).includes(role);
}

/** Roles allowed to read/edit roles, permissions, and user accounts. */
export const ROLES_ADMIN_ROLES: Role[] = [
  "GENERAL_MANAGER",
  "COMPANY_MANAGER",
  "ACCOUNTANT",
];

export function isRolesAdminRole(role: string | null | undefined): boolean {
  return !!role && (ROLES_ADMIN_ROLES as string[]).includes(role);
}

/**
 * Screens only the three admin roles reach, exactly as before they had keys:
 * user accounts, the roles matrix and the error reports were `adminOnly` in the
 * sidebar and `ADMIN` in the route table. They are here rather than in
 * ALL_PAGES so maintenance and workshop managers keep the access they have.
 */
export const ADMIN_ONLY_PAGES: Page[] = ["users", "rolesPermissions", "errorReports"];

/** Pages the treasury decision takes away from the two operational managers. */
export const TREASURY_PAGES: Page[] = ["treasury", "cashReceipt", "cashPayment"];

const WITHOUT_TREASURY = (pages: Page[]): Page[] => pages.filter((page) => !TREASURY_PAGES.includes(page));

export const ROLE_PERMISSIONS: Record<Role, Page[]> = {
  // The change log is deliberately not in ALL_PAGES: it is the owner's and the
  // accountant's screen, not one every manager reads.
  GENERAL_MANAGER: [...ALL_PAGES, "auditLog", ...ADMIN_ONLY_PAGES],
  COMPANY_MANAGER: [...ALL_PAGES, "auditLog", ...ADMIN_ONLY_PAGES],
  ACCOUNTANT: [...ALL_PAGES, "auditLog", ...ADMIN_ONLY_PAGES],
  // Momen's decision (24/12 12:59): the treasury is not a maintenance or
  // workshop screen. Both roles lose it completely — the treasury itself and
  // the two cash vouchers — and read the numbers from the cash reports, which
  // stay with them.
  MAINTENANCE_MANAGER: WITHOUT_TREASURY(ALL_PAGES),
  WORKSHOP_MANAGER: WITHOUT_TREASURY(ALL_PAGES),

  // المهندس — طلبات الصيانة المعينة عليه + عملاؤه المسندون إليه فقط
  ENGINEER: [
    "dashboard", "serviceRequests", "customers",
    // 1.7: needed for their own statement/sales. Those two routes are also
    // self-scoped, so this does not expose another engineer's earnings.
    "engineers",
    "copierTests",
  ],

  // موظف المبيعات — العملاء والمبيعات والعقود
  SALES_EMPLOYEE: [
    "dashboard", "customers", "sales", "contracts", "machines", "returns", "tradeIns",
    "copierTests",
  ],

  HR_MANAGER: [
    "dashboard",
    "hrDashboard",
    "hrEmployees",
    "hrAttendance",
    "hrLeaves",
    "hrPayroll",
    "hrSettings",
    "hrReports",
  ],

  // موظف — الخدمة الذاتية فقط
  EMPLOYEE: [
    "dashboard",
  ],
};

export const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];

/**
 * The roles the code itself defines: their keys are compared across the app
 * (permissions, scoping, engineer accounts) and their page sets come from
 * ROLE_PERMISSIONS.
 *
 * The roles screen may not rename them or edit their matrix. A rename stops the
 * key matching anything the code knows, and a trimmed matrix silently changes
 * what dozens of people can do — the engineer, sales and employee roles were
 * editable because only the full-access roles were marked `isSystem`.
 */
export const BUILTIN_ROLES: Role[] = ROLES;

export function isBuiltinRole(key: string | null | undefined): boolean {
  return !!key && (BUILTIN_ROLES as string[]).includes(key);
}

export const ROLE_LABELS_AR: Record<Role, string> = {
  GENERAL_MANAGER: "المدير العام",
  COMPANY_MANAGER: "مدير الشركة",
  ACCOUNTANT: "المحاسب",
  MAINTENANCE_MANAGER: "مدير الصيانة",
  WORKSHOP_MANAGER: "مدير الورشة",
  ENGINEER: "مهندس",
  SALES_EMPLOYEE: "موظف مبيعات",
  HR_MANAGER: "مدير الموارد البشرية",
  EMPLOYEE: "موظف",
};

/**
 * `Role.name` in the database is the Arabic label above, so the roles screens
 * showed Arabic role names to English users. This is the English side.
 */
export const ROLE_LABELS_EN: Record<Role, string> = {
  GENERAL_MANAGER: "General Manager",
  COMPANY_MANAGER: "Company Manager",
  ACCOUNTANT: "Accountant",
  MAINTENANCE_MANAGER: "Maintenance Manager",
  WORKSHOP_MANAGER: "Workshop Manager",
  ENGINEER: "Engineer",
  SALES_EMPLOYEE: "Sales Employee",
  HR_MANAGER: "HR Manager",
  EMPLOYEE: "Employee",
};

export const ROLE_LABELS: Record<"ar" | "en", Record<Role, string>> = {
  ar: ROLE_LABELS_AR,
  en: ROLE_LABELS_EN,
};

/**
 * Display name for a role, in the reader's language.
 *
 * Built-in roles come from the maps above. A role an admin created is not in
 * them, so its own stored name is used — that is the name the admin typed.
 */
export function roleLabel(
  roleKey: string,
  locale: "ar" | "en",
  storedName?: string | null,
): string {
  return ROLE_LABELS[locale][roleKey as Role] ?? storedName?.trim() ?? roleKey;
}

/**
 * Same problem as the names, one level down: `Role.description` for the built-in
 * roles is written in Arabic in the seed, so the English roles screen rendered
 * Arabic paragraphs. The Arabic text is kept identical to the seed values so the
 * two locales stay in step.
 */
export const ROLE_DESCRIPTIONS_AR: Record<Role, string> = {
  GENERAL_MANAGER: "صلاحية كاملة على كل الصفحات والإجراءات. محمي ولا يمكن تعديله.",
  COMPANY_MANAGER: "صلاحية كاملة على كل الصفحات والإجراءات.",
  ACCOUNTANT: "صلاحية كاملة على كل الصفحات والإجراءات.",
  MAINTENANCE_MANAGER: "صلاحية كاملة على كل الصفحات والإجراءات.",
  WORKSHOP_MANAGER: "صلاحية كاملة على كل الصفحات والإجراءات.",
  ENGINEER: "متابعة مهامه وعملائه فقط.",
  SALES_EMPLOYEE: "المبيعات والعملاء والعقود.",
  HR_MANAGER: "صلاحية كاملة على كل الصفحات والإجراءات.",
  EMPLOYEE: "الخدمة الذاتية فقط.",
};

export const ROLE_DESCRIPTIONS_EN: Record<Role, string> = {
  GENERAL_MANAGER:
    "Full access to every page and action. Protected, and cannot be edited.",
  COMPANY_MANAGER: "Full access to every page and action.",
  ACCOUNTANT: "Full access to every page and action.",
  MAINTENANCE_MANAGER: "Full access to every page and action.",
  WORKSHOP_MANAGER: "Full access to every page and action.",
  ENGINEER: "Sees only their own tasks and their own customers.",
  SALES_EMPLOYEE: "Sales, customers and contracts.",
  HR_MANAGER: "Full access to every page and action.",
  EMPLOYEE: "Self-service only.",
};

export const ROLE_DESCRIPTIONS: Record<"ar" | "en", Record<Role, string>> = {
  ar: ROLE_DESCRIPTIONS_AR,
  en: ROLE_DESCRIPTIONS_EN,
};

/**
 * Display description for a role, in the reader's language. Custom roles have no
 * entry here, so the text the admin typed is shown as-is.
 */
export function roleDescription(
  roleKey: string,
  locale: "ar" | "en",
  storedDescription?: string | null,
): string | null {
  const known = ROLE_DESCRIPTIONS[locale][roleKey as Role];
  if (known) return known;
  const stored = storedDescription?.trim();
  return stored ? stored : null;
}

/**
 * Static role defaults for reference and seeding, not live access decisions.
 *
 * Do NOT use this for authorisation. The database is the source of truth: a
 * permission removed in the matrix must stop being granted immediately, and this
 * table cannot reflect that. Use requirePageAccess / requireAction on the server
 * and usePermissions().can / .canAct in the client.
 */
export function hasPageAccess(role: string | undefined, page: Page): boolean {
  if (!role) return false;
  const permissions = ROLE_PERMISSIONS[role as Role];
  if (!permissions) return false;
  return permissions.includes(page);
}
