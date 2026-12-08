# QA round 6 progress

Branch: `qa-fixes-round6` (merged to `main` per owner request).
Demo login accounts stay until launch: remove them before launch.

| Task | Status | Commit | Type check | Lint | Tests | Build |
| --- | --- | --- | --- | --- | --- | --- |
| 1 Customer statement opens in-app dialog | done | c01d207 | pass | pass | pass | pass |
| 2 Service request save (role gate removed, whitelist, real error, role & payload tests) | done | c01d207 + round6-cont | pass | pass | pass | pass |
| 2-b Delete invoice with collected receipt blocked; receipt reversal undoes paidAmount | done | c01d207 | pass | pass | pass | pass |
| 2-c VAT per-invoice rate, default 14, tax line | done | c01d207 | pass | pass | pass | pass |
| 3 Manual attendance Cairo day, workedMinutes (timezone-independent instant parsing + tests) | done | 983adc5 + round6-cont | pass | pass | pass | pass |
| 4 Sequential PO-YYYY-NNNNNN (additive migration + concurrency/legacy tests) | done | 983adc5 + round6-cont | pass | pass | pass | pass |
| 5 PO number in statements | done | 983adc5 | pass | pass | pass | pass |
| 6 List refresh after mutations | done for sales (no-store fetch), purchases; payroll/treasury already notify | 5a2700f | pass | pass | pass | pass |
| 7 Inventory negative filter | verified, already correct | - | pass | pass | pass | pass |
| 8 Job title counts merged | done | fc15f20 | pass | pass | pass | pass |
| 9 Stats skeleton while loading | done | fc15f20 | pass | pass | pass | pass |
| 10 Attendance NaN | done via 3 | 983adc5 + round6-cont | pass | pass | pass | pass |
| 11 Treasury supplier hint | done | fc15f20 | pass | pass | pass | pass |
| 12 Purchase form default DRAFT | done | c01d207 | pass | pass | pass | pass |
| 13 Arabic number direction mark stripped | done | fc15f20 | pass | pass | pass | pass |
| 14 Purchase delete dialog wording | done | 5a2700f | pass | pass | pass | pass |
| 15 Treasury numbering note | done | 5a2700f | pass | pass | pass | pass |
| 16 Employee label LTR & seed/code consistency (`EMP-NNN` + `nextEmployeeCode`) | done | fc15f20 + round6-cont | pass | pass | pass | pass |
| 18 (not in list) | N/A | - | pass | pass | pass | pass |
| 19 Customer delete shows linked counts | done | fc15f20 | pass | pass | pass | pass |
| 20 PO time | done | fc15f20 | pass | pass | pass | pass |
| 21 Global VAT setting (`SystemSetting.defaultVatRate` migration, `/api/settings/system` + `/api/settings/vat`, Settings & Sales UI, tests) | done | round6-cont | pass | pass | pass | pass |
| Payroll off-cycle run (scopeKey migration, `EMP:`/`DEPT:` bug fix, preview/confirm UI + scope selector, duplicate/totals tests) | done | 2d66bf0 + 6eb7db7 + round6-cont | pass | pass | pass | pass |
| Investor 0% ownership allowed with warning (POST + PUT warning, profit distribution 0% safe, tests) | done | 2d66bf0 + round6-cont | pass | pass | pass | pass |
| Guides page updated for global VAT, off-cycle payroll, PO numbers, 0% investor | done | round6-cont | pass | pass | pass | pass |

---

# QA round 7 (dashboard and its numbers) progress

Branch: `qa-fixes-round7-dashboard`, based on `origin/main` (741d66e), which already contains all of `qa-fixes-round6` (PR #3 content, both migrations) plus one later commit. Not merged; waiting for Momen's review.
New migration: `20261204200000_product_min_stock` (adds nullable `Product.minStock`, additive).

| Task | Status | Notes | Type check | Lint | Tests | Build |
| --- | --- | --- | --- | --- | --- | --- |
| T1 confirmed collections | done | POSTED IN RECEIPT vouchers of customers/contracts/invoice payments, net of reversals; investor, settlement, employee, supplier excluded | pass | pass | pass | pass |
| T2 internal sale | done | DELETE /api/sales/intercompany/[id] with full reversal (stock, debt, payments, journals); button shown; internal price must be > 0 (UI + API) | pass | pass | pass | pass |
| T3 service request delete | done | API role rule aligned with the page (full-access roles); Arabic 403 and 500 messages | pass | pass | pass | pass |
| T4 replacement invoice in sales | done (a); (b) not reproducible | dashboard and sales page total are net of trade-in; list and filter already use orderDate | pass | pass | pass | pass |
| T5 returns page | done | counts/values approved only, separate rejected card, RET- fallback instead of raw id | pass | pass | pass | pass |
| T6 low stock | done | per-product minStock (API), low = 1..min (default 5), filters low/out, alert links to /inventory?filter=low; product form field not added | pass | pass | pass | pass |
| T7 dashboard links | done | ?scope= filters, machines ?status=service, quick actions open forms (?add=1), request company from customer | pass | pass | pass | pass |
| T8 investors | done (see notes) | monthly profit accrues even at 0% ownership; distribution rows now have a delete button in the investor view (API existed); statement already refreshes via onChanged after add/delete. Expense link: treasury already links an investor when party type is مستثمر; old free-text 'مستثمرين' expense not auto-linked (ambiguous owner, needs manual re-entry). Test treasury not added (owner data) | pass | pass | pass | pass |
| T9 contracts | done | Arabic error, paid capped to value, "not started" status and not counted active, cancel text | pass | pass | pass | pass |
| T10 resolve request | partly | needs engineer, confirm, reopen. Resolution note skipped: ServiceRequest has no note column, needs a migration + model change, not cheap | pass | pass | pass | pass |
| T11 sales forms | done | duplicate categories removed; product picker has 'عرض المزيد' beyond 100; sales line warns when tier price is 0 | pass | pass | pass | pass |
| T12 negative stock report | done | sum-of-units card removed, hint reworded, zero-cost warning | pass | pass | pass | pass |

Known failing test on base (not from this branch): `tests/api/returns-simple.test.ts` "records a new sale return as pending" fails on origin/main too.


## QA round 7 follow-up (C1-C12, review of 59ad7e0)

| Task | Status | Notes | tsc | Lint | Tests | Build |
|---|---|---|---|---|---|---|
| C1 internal sale | done | IC invoice now posts a PAYMENT voucher (destination) and a RECEIPT voucher (source), description `[IC] <invoice>`, partyType OTHER; PUT reverses and re-posts; DELETE reverses both in the same transaction. Dashboard counts internal sales for the source and internal purchases for the destination. /purchases already listed the internal invoice (purchases-feed) | pass | pass | pass | pass |
| C2 add customer + alert links | done | customers page uses useAutoAddForm; alert links use ?scope=urgent / ?scope=unassigned | pass | pass | pass | pass |
| C3 low stock | done | alert counts all product types, same as the inventory list | pass | pass | pass | pass |
| C4 expense treasury | done | root cause: /api/expenses/batch (used by the form) created no voucher. Now posts a PAYMENT voucher per expense; form has a treasury picker (default = company default); table has a treasury column | pass | pass | pass | pass |
| C5 investor expense | done | optional investor field on the form (voucher becomes partyType INVESTOR); GM-only "ربط بمستثمر" for existing expenses with a voucher (POST /api/expenses/[id]/link-investor). No auto-link by name | pass | pass | pass | pass |
| C6 resolution note | done | new migration 20261205090000_service_request_resolution_note (ServiceRequest.resolutionNote); API rejects RESOLVED without a note; modal asks for it; shown in the table | pass | pass | pass | pass |
| C7 negative-stock sentence | done | shown only while at least one company blocks negative sales (new read-only /api/reports/negative-stock/policy) | pass | pass | pass | pass |
| C8 payroll delete | done | delete button for unlocked runs (hrPayroll delete permission). Cards already count regular monthly runs only | pass | pass | pass | pass |
| C9 sales date | done (no backfill needed) | SalesOrder.orderDate is NOT NULL in the schema and both create routes set it, so no null rows can exist; no data script. /sales now opens on the current month (the date filter already existed; "reset filters" shows all) | pass | pass | pass | pass |
| C10 header titles | done | 9 routes added using existing navigation keys | pass | pass | pass | pass |
| C11 English labels | done | removed English parentheses from 12 ar.json labels (attendance, leaves, payroll status) | pass | pass | pass | pass |
| C12 numbering | partial | service requests now SR-YYYY-NNNNNN via nextDocumentNumber. Sales orders NOT done: SalesOrder has no order-number column and the SO-XXXXXXXX reference is derived from the id in about 10 places (UI, invoices API, receipt descriptions searched by that text). Needs a column + migration + backfill decision | pass | pass | pass | pass |

## QA round 7 follow-up (C13-C16, review fixes)

| Task | Status | Notes | tsc | Lint | Tests | Build |
|---|---|---|---|---|---|---|
| C13 expense delete/edit | done | DELETE reverses a live POSTED voucher (cash refund + linked expense removal atomic); edit detaches expenseId before reversing, then reposts for amount/treasury changes, or updates the voucher in place for description/category/date. Date and treasury are editable in the UI. | pass | pass | pass | pass |
| C14 link investor without voucher | done | GM endpoint now creates the missing PAYMENT voucher (selected/default treasury, `partyType INVESTOR`, `skipSideEffects`) instead of returning 409; UI asks for a treasury only when no live voucher exists. | pass | pass | pass | pass |
| C15 internal-sale treasury | done | destination/source treasuries are selectable on create/edit; posting checks the paying treasury and returns `INTERCOMPANY_TREASURY_INSUFFICIENT` (409) with name/balance unless confirmed; edits reuse the previous legs; GET /api/sales exposes the leg treasury ids. | pass | pass | pass | pass |
| C16 payroll delete guard | done | unlocked but already-applied runs (journal entry, disbursement, advance/installment/bonus/penalty) now return `PAYROLL_HAS_APPLIED_EFFECTS` (409); locked runs return `PAYROLL_LOCKED` (409). | pass | pass | pass | pass |

Known failing test on base (not from this branch): `tests/api/returns-simple.test.ts` "records a new sale return as pending" (reproduced on `main` with local changes stashed).

---

## QA round 8 progress (M1-M9, Verification, T1-T5)

| Task | Status | Notes | tsc | Lint | Tests | Build |
|---|---|---|---|---|---|---|
| M1 Returns invoice/PO selection & qty clamp | done | `src/app/(dashboard)/returns/page.tsx`, `src/app/api/returns/orders/route.ts`, `src/app/api/returns/route.ts`: fixed line identification (`item.id ?? item.productId`) and clamped return quantity against `maxReturnable`; `tests/api/returns-orders-route.test.ts` & `tests/api/returns-simple.test.ts` updated/passing | pass | pass | pass | pass |
| M2 Sales internalPrice auto-fill & warning | done | `src/app/(dashboard)/sales/page.tsx`: `updateInterRow` and `handleInterToCompanyChange` auto-fill `internalPrice` from target company pricing tier and display `"سعر الشريحة غير مسجل"` warning when tier price `<= 0` | pass | pass | pass | pass |
| M3 Live list & modal refresh (`sales`, `expenses`, `investors`) | done | Added `cache: "no-store"`, optimistic UI removal/updates + `await fetchData()`/`fetchAll()`, `force-dynamic` on `/api/expenses`, `/api/investors`, `/api/investors/[id]`, awaited `onSuccess()` in `RecordInvestorPaymentModal`, and live refresh for open investor statement/detail modals | pass | pass | pass | pass |
| M4 Leaves multi-company scope | done | `src/app/api/hr/leaves/route.ts` uses `hrCompanyListFilter` across granted `UserCompanyAccess` companies + `force-dynamic`; updated `tests/api/hr-leave-reverse.test.ts` and added test in `tests/api/qa-round8-fixes.test.ts` | pass | pass | pass | pass |
| M5 Treasury decimal precision | done | Added `treasuryMoneyFormatter` (`maximumFractionDigits: 2`) in `src/components/reports/format.ts` and wired it into `src/app/(dashboard)/treasury/page.tsx` so fractional balances/entries stay exact instead of whole-EGP rounding | pass | pass | pass | pass |
| M6 Investors overpayment & positive advance label | done | `src/components/RecordInvestorPaymentModal.tsx` requires explicit `"تأكيد صرف دفعة مقدمة"` confirmation when `newBalance < 0`; `InvestorStatementModal.tsx`, `src/lib/investor-statement.ts`, and `investors/page.tsx` show `"دفعة مقدمة"` with positive `Math.abs(balance)` | pass | pass | pass | pass |
| M7 Expenses edit investor link & missing voucher prompt | done | `src/app/api/expenses/[id]/route.ts` supports linking/unlinking `investorId` on edit and returns `409 EXPENSE_NO_TREASURY_VOUCHER` if no live voucher exists unless `confirmCreateVoucher: true`; `expenses/page.tsx` edit modal exposes optional investor selector and confirmation dialog | pass | pass | pass | pass |
| M8 Products multi-warehouse clarity | done | `src/app/(dashboard)/products/page.tsx` labels stock as `"الكمية المتاحة (كل المستودعات)"` and shows per-warehouse breakdown (`stockDetailsByProduct`) in table & view modal | pass | pass | pass | pass |
| M9 Clearer warnings & confirmations | done | M9.1 formatted balance/amount in `INTERCOMPANY_TREASURY_INSUFFICIENT`; M9.2 expense delete mentions voucher reversal; M9.3 payroll delete names month/year, company, and employee count; M9.4 IC sale delete mentions destination purchase & both vouchers; M9.5 IC sale modal shows balance on both receiving & paying treasuries | pass | pass | pass | pass |
| للتحقق Rejected advance payroll exclusion & draft delete | done | Verified `src/lib/services/hr/payroll-service.ts` & `/api/hr/payroll/[id]/route.ts` exclude `REJECTED` advances (`status: { in: ["APPROVED", "DEDUCTING"] }`) and `DRAFT` delete leaves advances untouched; hardened `lockPayrollRun` `monthSchedules` filter with `Advance: { status: { in: ["APPROVED", "DEDUCTING"] } }` | pass | pass | pass | pass |
| T1 Contracts treasury selector | done | `src/app/(dashboard)/contracts/page.tsx` fetches `/api/treasury?includeShared=true` and adds `"الخزينة (تحصيل)"` selector on create; `src/app/api/contracts/route.ts` forwards `treasuryId` to `postTreasuryTransaction` | pass | pass | pass | pass |
| T2 Payroll advance default treasury confirm | done | `src/app/(dashboard)/hr/payroll/page.tsx` shows resolved default treasury name & balance on default option and prompts `"سيتم الصرف من: <الخزينة>"` before submit | pass | pass | pass | pass |
| T3 Dashboard `?add=1` quick actions | done | `src/hooks/useAutoAddForm.tsx` uses module-level `pendingAddPath` + direct `window.location.search` check to eliminate child/parent `useEffect` timing race | pass | pass | pass | pass |
| T4 Dashboard low stock vs `/inventory?filter=low` | done | `src/app/(dashboard)/inventory/page.tsx` excludes inactive products (`item.product?.isActive !== false`) in `stockFilter === "low"` to match `/api/dashboard` | pass | pass | pass | pass |
| T5 Dashboard `"زيارات هذا الشهر"` filter | done | `src/app/(dashboard)/page.tsx` links KPI cards to `/service-requests?scope=month`; `src/app/(dashboard)/service-requests/page.tsx` implements `scope === "month"` filtering + removable scope badge | pass | pass | pass | pass |

---

## QA round 9 progress (File 1: R9-1..R9-8, File 2: R9-9..R9-12)

| Task | Status | Notes | tsc | Lint | Tests | Build |
|---|---|---|---|---|---|---|
| R9-1 `/expenses` PUT/DELETE live refresh | done | Added `export const dynamic = "force-dynamic"` to `src/app/api/expenses/[id]/route.ts`; `expenses/page.tsx` updates state optimistically & awaits `fetchData()` (`cache: "no-store"`) on edit/delete | pass | pass | pass | pass |
| R9-2 `/returns` POST/DELETE/PATCH live refresh | done | Added `export const dynamic = "force-dynamic"` to `src/app/api/returns/route.ts`; `returns/page.tsx` updates state optimistically & awaits `fetchData()` (`cache: "no-store"`) after POST/DELETE/PATCH | pass | pass | pass | pass |
| R9-3 `/returns` unified `SO-...` invoice number | done | `returns/page.tsx` uses `displayOrderReference` (`SO-XXXXXXXX` / `PO-XXXXXXXX` / `orderNumber`) in invoice dropdown, `"رقم الطلب"` table column, view modal, and search filter; `GET /api/returns` includes `purchaseOrder.orderNumber` | pass | pass | pass | pass |
| R9-4 `/products` vs `/sales` stock clarity | done | `src/app/(dashboard)/sales/page.tsx` tracks `totalStockByProduct` across all warehouses/companies and displays `(من أصل X في كل المستودعات)` beside selected company main-warehouse `availableQty` in regular & intercompany sales | pass | pass | pass | pass |
| R9-5 `/sales` trade-in product picker & stock movement | done | `sales/page.tsx` replaces free-text trade-in name with `SelectWithAdd` from company products + optional notes; `src/lib/trade-in-items.ts` reuses `productId`, posts `PURCHASE_IN` stock movement + `TradeInItem`, and restricts `removeTradeInItems` deletion to `isTradeIn: true` | pass | pass | pass | pass |
| R9-6 `?add=1` on `/suppliers` & `/expenses` | done | Wired `useAutoAddForm` + `<AddFormBoundary />` in `suppliers/page.tsx`; replaced manual `erp-open-add` listener with `useAutoAddForm` in `expenses/page.tsx` | pass | pass | pass | pass |
| R9-7 `/returns` delete confirmation impact | done | `returns/page.tsx` `handleDelete` explains stock return and customer/company balance reversal before deleting | pass | pass | pass | pass |
| R9-8 `/returns` approved card label | done | Updated `returns.totalReturns` in `src/i18n/ar.json` (`"المرتجعات المعتمدة"`) & `src/i18n/en.json` (`"Approved Returns"`) | pass | pass | pass | pass |
| R9-9 `/hr/leaves` detailed approve confirm | done | `GET /api/hr/leaves` selects `annualLeaveBalance`; `leaves/page.tsx` `handleApprove` displays employee name/code, leave type, dates, days, current & post-approval balance, plus insufficient-balance warning | pass | pass | pass | pass |
| R9-10 `/investors` advance-payment confirm & toast overlap | done | Moved toast stack in `UIProvider.tsx` from `bottom-4 left-1/2` to `bottom-4 start-4` so toasts never block centered modal action buttons; `RecordInvestorPaymentModal.tsx` confirm dialog titled `"متابعة كدفعة مقدمة"` | pass | pass | pass | pass |
| R9-11 `/hr/payroll` Arabic bonuses/penalties tabs | done | Removed `(Bonuses)` and `(Penalties)` from sub-tab labels in `src/app/(dashboard)/hr/payroll/page.tsx` | pass | pass | pass | pass |
| R9-12 Arabic 404 page inside `(dashboard)` | done | Added `src/app/(dashboard)/not-found.tsx` with Arabic 404 message and `"الرجوع إلى لوحة التحكم"` link while keeping sidebar & header | pass | pass | pass | pass |

---

## QA round 14 progress (Merged report execution on `main`)

| Task | Status | Notes | tsc | Lint | Tests | Build |
|---|---|---|---|---|---|---|
| W3 (`واقف 1`) Empty customer dropdown in `/sales` & 5 screens | done | `/api/customers?fields=id,name` now returns `companyIds` (plus optional `?company=`); `customersForCompany` reads `companyIds` or `ledgers` | pass | pass | pass | pass |
| W4 (`واقف 2`) Demo quick-login exposure on `/login` | done | Gated `showTestAccounts` by `NODE_ENV !== "production" && NEXT_PUBLIC_SHOW_TEST_ACCOUNTS === "true"` and removed phone display from cards | pass | pass | pass | pass |
| Bug 3 (`64`) CASH draft purchase marked PAID | done | `normalizePurchasePayment` keeps `DRAFT`/`CANCELLED` orders as `paidAmount: 0, paymentStatus: "PENDING"` until received/paid | pass | pass | pass | pass |
| Bug 4 (`65`) Missing company treasury falls back to shared | done | Removed `companyId: null` fallback in `ensureDefaultTreasury` so each company gets its own `MAIN` treasury | pass | pass | pass | pass |
| Bug 5 (`72`) Negative company sales on dashboard | done | Clamped company `sales` and `netSalesTotal` at `>= 0` in `buildCompanyPerformance` and `/api/dashboard` | pass | pass | pass | pass |
| Bug 6 (`12`) `dashboard.returnsTotal` raw key | done | Added `dashboard.returnsTotal` to `src/i18n/ar.json` and `src/i18n/en.json` | pass | pass | pass | pass |
| Bug 7 (`66`) Search by purchase order number | done | Added `orderNumber`, `invoiceNumber`, and `id` matching in `/purchases` filter | pass | pass | pass | pass |
| Bug 8 (`67`) Accountant draft cancellation & supplier delete reason | done | Added `"إلغاء"` button on `DRAFT` orders for `purchases:edit`; `DELETE /api/suppliers/[id]` lists linked PO numbers | pass | pass | pass | pass |
| Bug 9 (`68`) PO number mismatch in treasury voucher | done | Forwarded `orderNumber: created.orderNumber` to `syncPurchasePayment` in `POST /api/purchases` | pass | pass | pass | pass |
| Bug 11 (`33`) Title counts glued to title | done | Added explicit space before count `span` on `/customers`, `/suppliers`, `/expenses` | pass | pass | pass | pass |
| Bug 12/13/79 (`23/24/79`) Locale-aware numerals in HR & `/trade-ins` | done | Wired `formatNumberByLocale` in `/hr`, `/hr/attendance`, `/hr/leaves`, `/trade-ins` | pass | pass | pass | pass |
| Bug 14 (`35`) Truncated company name in product tiers | done | Fixed `"شركة قطاعي"` -> `"شركة القطاعي"` in `src/app/(dashboard)/products/page.tsx` | pass | pass | pass | pass |
| Bug 16 (`76`) Spare parts report columns | done | Updated `loadSparePartMatrix` & `/reports/spare-parts` to display `name`, `sku`, `stockQty`, `purchasePrice` | pass | pass | pass | pass |
| Bug 17 (`77`) Permanent 403 banner on `/error-reports` | done | Gated action buttons with `canAct("errorReports", "edit")` and suppressed 403 error toast on read | pass | pass | pass | pass |
| Bug 18 (`78`) Empty treasury column in `/expenses` | done | Loaded `treasuryTransaction.treasury` in `/api/expenses` and rendered `"بدون سند"` fallback | pass | pass | pass | pass |
| Bug 19 (`70`) Treasury modals accessibility | done | Added `role="dialog"`, `aria-modal="true"`, `aria-label`, and `htmlFor` in `treasury/page.tsx` | pass | pass | pass | pass |
| Bug 20 (`52`) Duplicate field IDs in product & company modals | done | Replaced static `product-field-7` & `company-field-1` inside `.map()` loops with unique per-field IDs | pass | pass | pass | pass |
| Bug 21 (`71`) Dialogs defaulting to newest test company | done | Added `pickDefaultCompanyId` in `src/lib/default-company.ts` and applied in `/hr/employees` and `/treasury` | pass | pass | pass | pass |
| Bug 23 (`69`) Duplicate delete confirmation in expense categories | done | Removed concatenated `common.deleteConfirm` in `expenses/categories/page.tsx` | pass | pass | pass | pass |
| Bug 25/26 (`40/61`) Machines dropdown payload & permissions cache | done | Added `/api/machines?fields=id,serialNumber,model` light shape for `/contracts` + 5-min `sessionStorage` cache in `PermissionsProvider` | pass | pass | pass | pass |
| Bug 31 (`11`) Expiring contracts 42 vs 44 mismatch | done | Unified 30-day window + `startDate <= now` via `expiringContractWhere` across `/api/dashboard` and `/api/contracts` | pass | pass | pass | pass |
| Bug 32 (`10`) Payroll empty-scope rejection reason | done | Enhanced `EMP` empty-scope error in `payroll-service.ts` to explain inactive status or future `hireDate` | pass | pass | pass | pass |
| Bug 53 (`53`) Employee delete dialog naming | done | Included employee name and code in `/hr/employees` delete confirmation | pass | pass | pass | pass |


## QA round 10 (review of the round-10 list)

Commits: `9f94ab9` (T1/T2/T9) and `a4fbfa0` (T3-T8, T10, T12). Branch `qa-fixes-round7-dashboard`, PR #4. Nothing merged.

| Task | Status | Notes | tsc | Lint | Tests |
|---|---|---|---|---|---|
| T1 over-refund / stuck negative balance | done (code) + decision | approval now refunds only the unpaid part of the invoice to the customer balance and pays the rest as cash; previous approved returns are subtracted once, so a second return cannot refund twice. Dashboard netting not done — see decision D1 | pass | pass | pass |
| T2 approved return that is undone | done | new status REVERSED (migration 20261205130000), reject-from-APPROVED and delete both restore only the debt part and reverse the cash voucher by return/order number | pass | pass | pass |
| T3 investor delete with posted treasury | done | DELETE returns 400 with count + total in Arabic when POSTED movements exist; the confirm dialog states the count and total before the attempt. Creating an investor with capital still posts a receipt voucher, now explicit: a checkbox (on by default) lets him skip it for historical capital that never entered the treasury | pass | pass | pass |
| T4 distribution company + validation | done (see D2) | companyId required and validated, investors filtered by company, totalProfit > 0, ownership sum <= 100; cycle itself has no companyId column | pass | pass | pass |
| T5 sales-employee permissions | done | workshop movements answer 403 for a signed-in user without access; /api/customers limited to the user's company through the company ledger; the inventory catalog (source of every product picker, including the new-invoice dialog) is scoped to the user's company; delete on /sales hidden without `sales:delete`; /unauthorized wording aligned | pass | pass | pass |
| T6 expense edit category | done | shared/system categories (no companyId, e.g. مصروفات خزينة) stay in the form, the record's own category is prepended so the select never opens blank, missing category says "الفئة مطلوبة", save already refreshes via fetchData | pass | pass | pass |
| T7 workshop "بيع" movement | done (see D3) | warning under the type select: no stock, no invoice, no treasury; delete icon has title and aria-label | pass | pass | pass |
| T8 CSV/Excel export | done except real xlsx | formula-injection guard with a test; export dates and date defaults now use Cairo time, so a file exported after midnight no longer shows the previous day; the sales export gained trade-in discount, tax, net, paid and remaining columns, with their labels in ar/en. No spreadsheet library in the project, so the file is still CSV named as Excel | pass | pass | pass |
| T9 raw cuids in descriptions | done | return refund and reversal descriptions use the return/order number; the sale edit/delete reversal reasons and the sales refund voucher use the SO reference; `returns-simple.ts` writes Arabic and the reversal reason is Arabic | pass | pass | pass |
| T10 Arabic 404 | done | `src/app/(dashboard)/not-found.tsx` inside the dashboard group | pass | pass | pass |
| T11 unified ar-EG number formatting | done | one helper (`src/lib/format-number.ts`); 68 bare `toLocaleString()` calls in 13 screens now go through `formatNumberAr`, so payroll reads Arabic-Indic digits like treasury, expenses and returns | pass | pass | pass |
| T12 Arabic-only error text | done | error dialog hides the English block in the Arabic UI; error-reports list shows the Arabic line only | pass | pass | pass |
| T13 small UI items | done (5 of 6) | Escape closes every FormModal; the return form's help text is conditional on cash vs credit; the investor list refetches right after save; the invoice summary already shows "خصم استبدال"; the payroll cancelled label now reads "ملغاة / ملغي" so it fits both a reward and a penalty. Open: the reversed date in the returns add picker — the only date on that screen renders through DateTimeCell, which already forces left-to-right | pass | pass | pass |

Known failing test on base (not from this branch): `tests/api/returns-simple.test.ts` "records a new sale return as pending".

### Decisions taken (owner delegated)

- **D1 — returns are not netted out of the sales card.** Netting would silently change every past month's sales total in the dashboard and in the exports the accountant reconciles. Approved returns already appear as their own line on /returns and as treasury vouchers, which is traceable. If he wants a net figure, it should be a separate card.
- **D2 — distribution cycles carry no company column.** The investors are filtered by the chosen company, but the cycle row does not store it. Adding the column is a schema change; say the word and it goes in with a migration.
- **D3 — the workshop "بيع" option stays, with a warning.** Removing it would strand rows already saved with that type and break the type filter. The warning says plainly that nothing is posted.
- **D4 — CSV only for exports.** The project has no spreadsheet library. Adding one is a dependency decision for him.
- **D5 — investor delete is blocked, not cascaded.** Posted treasury rows are accounting records; cascading would erase them. The message tells him to deactivate instead.

### Round 10 follow-up (branch round-10, cut from main)

The five round-10 commits were cherry-picked onto a branch cut from current main, and the remaining items were finished there.

| Item | Status | Notes |
|---|---|---|
| Investor overpayment | done | The API now refuses a payment above the investor's due balance with 409 `ADVANCE_CONFIRMATION_REQUIRED` unless the caller sends `confirmAdvance`; the payment dialog sends it only after the user accepts the advance confirmation. Test added. |
| Money-risk tests | done | legacy return with no returnNumber reverses to REVERSED without crashing; an earlier approved return is counted once so the debt is not refunded twice (1000 invoice, 400 paid, 200 already returned, 500 returned -> 400 to debt, 100 cash); investor payment refusal test |
| T6 expenses list refresh | verified already fixed on main | the save handler updates the row from the response and then awaits fetchData(), so the edited row no longer keeps its old value |
| T10 Arabic 404 | already fixed on main in round 9 | main already had `(dashboard)/not-found.tsx`; the duplicate was dropped in the cherry-pick |
| returns-simple failing test | not a real failure on round-10 | it passes on main; the old branch was behind |

## QA round 15 progress

| Task | Status | Notes |
|---|---|---|
| Bug 1 — Recent vouchers refresh on `/treasury/receipt` & `/treasury/payment` | done | Split one-time static lookups (`companies`, `customers?fields=id,name`, `suppliers`, `expense-categories`) from dynamic refresh (`treasury` + `treasury/transactions?voucherType=...&limit=12`) and prepended `created` immediately in `TreasuryVoucherWorkspace.tsx` |
| Bug 2 — Accountant `/api/users` & `/settings/roles` exposure | done | Removed `"ACCOUNTANT"` from `ROLES_ADMIN_ROLES` in `src/lib/permissions.ts` (`GENERAL_MANAGER`, `COMPANY_MANAGER` only) |
| Bug 3 — Backfill 50 legacy `PurchaseOrder` rows with `orderNumber = null` | stopped (DB approval) | Production DB backfill script cannot be run without explicit owner approval |
| Bug 4 — Reverse & print actions on `/treasury/receipt` & `/treasury/payment` | done | Added `"عكس"` button + mandatory-reason dialog (`POST /api/treasury/transactions/[id]`) and `"طباعة"` button per row in `TreasuryVoucherWorkspace.tsx` |
| Bug 5 — 5-minute `sessionStorage` permissions cache delay | done | Switched `PermissionsProvider.tsx` to stale-while-revalidate: renders cached permissions immediately and verifies `/api/permissions/stamp` on load, refetching `/api/permissions/me` on mismatch |
| Bug 6 — `/api/machines` light payload size | done | Added `?q=` and `?limit=` (capped at 500) support and trimmed light-shape `select` to `{ id, serialNumber, model, currentStatus }` in `src/app/api/machines/route.ts` |

## QA Final Merged progress

| Task | Status | Notes |
|---|---|---|
| Req 1 — Full permissions for `ACCOUNTANT` & `COMPANY_MANAGER` = `GENERAL_MANAGER` | done (code) | Added `ACCOUNTANT` & `COMPANY_MANAGER` to `IRREDUCIBLE_ROLES` and `ACCOUNTANT` back to `ROLES_ADMIN_ROLES` in `src/lib/permissions.ts`; updated `/api/roles` & `/api/roles/[id]/permissions` to report full counts/grants for irreducible roles; updated `verify-prod.ts` / `verify-rbac.ts` |
| Bug 1 — User form missing company select | done | Added `<select id="user-company">` in `src/app/(dashboard)/settings/page.tsx` loading `/api/companies` |
| Bug 2 — Cash sale & return on company without treasury | done | Added `requireCompanyTreasury` in `src/lib/treasury.ts` and wired `sales-treasury.ts`, `api/sales/route.ts`, `api/returns/[id]/route.ts`, and `returns-simple.ts` to reject with `NO_COMPANY_TREASURY` instead of silently marking PAID or auto-creating a treasury |
| Bug 3 — Engineer creation with `areas` | done | Normalized `areas` to accept both `string` and `{ areaName }` in `POST /api/engineers` and `PUT /api/engineers/[id]` |
| Bug 4 — Engineer phone without password | done | Only require/create login account when `accountPassword` or explicit `accountPhone` is provided in `POST /api/engineers` |
| Bug 82 — Engineer delete warning for login account | done | Added linked login account notice in `engineers/page.tsx` delete confirmation and allowed `ACCOUNTANT` in `DELETE /api/engineers/[id]` |
| Bug 9 — Settlement customer list + `?company=` filters | done | Filtered settlement customer picker via `customersForCompany` in `settlements/page.tsx`; added `?company=` support in `api/treasury/transactions` & `api/returns` |
| Bug 10 — Service requests edit/cancel/labels | done | Added Edit modal/button, Cancel button in assign row, and accessible location/machine labels in `service-requests/page.tsx` |
| Bug 11 — Investor capital receipt unchecked by default | done | Changed `postCapitalReceipt` default to `false` in `investors/page.tsx` |
| Bug 12(a/e) & 80 — Treasury receipt/payment & add-treasury defaults | done | Removed default company/treasury pre-selection in `TreasuryVoucherWorkspace.tsx`; changed `openAddTreasuryModal` in `treasury/page.tsx` to avoid defaulting to shared treasury |
| Bug 13 — Delete orphan inventory row | done | Added `DELETE /api/inventory?id=...` and gated delete button in `inventory/page.tsx` |
| Bug 14 & 81 — Contract number reuse after delete | done | Updated `nextContractNumber` in `src/lib/contract-number.ts` to use `DocumentSequence` |
| Bug 15 & 22 — Immediate list refresh after save/delete | done | Awaited `refresh()` after mutations in `settlements/page.tsx` |
| Bug 24 — `/api/customers` light shape `?q=` & `?limit=` | done | Added optional `?q=` and `?limit=` (capped at 500) to light shape in `src/app/api/customers/route.ts` |
| Bug 7 — `MAINTENANCE_MANAGER` / `WORKSHOP_MANAGER` / `HR_MANAGER` full access | open decision | Kept unchanged pending owner decision |
| DB/Non-code items (Product.companyId, PO/STL backfills, zero payroll row, test data cleanup) | stopped (DB approval) | Production DB scripts/deletions require explicit owner approval |

## QA Final (v7) progress

| Task | Status | Notes |
|---|---|---|
| Bug 1 — Engineer delete leaves login account active | done | Updated `DELETE /api/engineers/[id]` to delete unreferenced `ENGINEER` `User` + sessions (or deactivate both engineer & user when visits/requests exist) |
| Bug 2 — Company delete fails without blocker details & `customerLedger` | done | Updated `DELETE /api/companies/[id]` to return detailed `blockers` counts and auto-clean `customerLedger` when no other blockers exist |
| Bug 3 & Section 5 — Clean test companies & test data from DB | done (DB backed up) | Backed up to scratch JSON, deleted `شركة مؤمن تيست` & `شركة مؤمن تيست كيو إيه` plus their 2 test customers, 2 ledgers, 1 test treasury, 5 txs, and 1 warehouse; verified 3 real companies, 6 treasuries (`-132,640`), 77 real users |
| Bug 4 — Role action counts (`HR_MANAGER` vs `EMPLOYEE`) | done (HR) / open (EMPLOYEE) | Trimmed 94 off-page actions from `HR_MANAGER` (`29` actions on `11` pages); kept `EMPLOYEE` (`15` users) unchanged pending owner decision |
| Bug 5 — Backfill 50 legacy `PurchaseOrder` `orderNumber` | done (DB) | Backfilled all 50 `PurchaseOrder` rows chronologically (`PO-2026-000001`..`000050`) and updated `DocumentSequence` (`lastNumber: 50`) |
| Bug 6 — Machine company isolation | done (DB + code) | Linked 395 machines to 25 matching `Product` rows in DB; updated `GET /api/machines` scope to require `product.companyId` or `(productId: null AND (contracts OR currentOwner.ledgers))` |
| Bug 7 — Delete customer after deleted cash sale (reversed vouchers) | done | Updated `DELETE /api/customers/[id]` to unlink fully-reversed vouchers (`customerId: null`) and allow deletion when no live vouchers/orders/contracts/machines remain |
| Bug 8 — Purchase delete dialog naming PO & supplier | done | Updated `handleDelete` in `src/app/(dashboard)/purchases/page.tsx` to display PO number and supplier name |
| Bug 9 — Warehouse delete message separating inventory vs movements | done | Updated `DELETE /api/warehouses/[id]` to report `inventoryCount` vs `movementCount` separately |
| Bug 11 — Sales combobox accessibility (`listbox`/`option`) | verified | `SearchableSelect.tsx` already implements `role="listbox"`, `role="option"`, `aria-selected`, and arrow/Enter keyboard navigation |
| Bug 12 — Small UI fixes (`contracts` startDate `htmlFor`, `warehouses` delete naming) | done | Added `htmlFor`/`id` on `contract-start-date` in `contracts/page.tsx` and warehouse name in `warehouses/page.tsx` delete confirmation |

## Work Order (`a713b53e`) progress

| Task | Status | Notes |
|---|---|---|
| Item 1 — Global PO sequence & P2002 `orderNumber` retry/409 | done | Removed per-company `scope` from `nextDocumentNumber(tx, "PURCHASE", new Date())` in `src/app/api/purchases/route.ts`, added up-to-3 retries on `P2002` (`orderNumber`) and 409 Arabic error fallback |
| Item 2 — Customer delete `reversedIds` live-voucher check | done | Excluded both `reversedTransactionId != null` and `reversedIds.has(v.id)` from `liveVouchers` in `src/app/api/customers/[id]/route.ts` |
| Item 3 — Unlink non-exact machines & show unlinked badge | done (DB + UI) | Unlinked 232 spare-part/ambiguous machine-product links (kept 163 exact copier matches) and added `"غير مربوطة بشركة"` badge in `src/app/(dashboard)/machines/page.tsx` |
| Item 4 — Clean leftover test company `cmxcxkpv0000008jsyx2nt79r` | done (DB backed up) | Backed up to `scratch/db-backup-work-order-2026-12-07.json`, deleted test company + its customer, ledger, 2 txs, warehouse, movement, inventory row, archived product, and disabled treasury; verified 3 real companies, 6 treasuries (`-132,640`), 77 real users |
| Item 5 — v7 item 12 UI checklist | verified | `contract-start-date` `htmlFor` + `warehouses` delete naming fixed in `423f07e`; no `"Loading..."` strings in `machines/page.tsx` / `engineers/page.tsx` |

## Build 94b401e fixes progress

| Task | Status | Notes |
|---|---|---|
| Item 1 — Product edit overwriting stock quantity | done | Removed `quantity` from `openEdit` / edit `PUT` payload and hid quantity input in edit mode in `src/app/(dashboard)/products/page.tsx`; added unit test |
| Item 2 (v3) — Restore `product.purchasePrice` on PO delete/un-receive | done | Stored `[prevPrice:...]` in `PURCHASE_IN` `StockMovement.notes` inside `receivePurchaseIntoStock` and restored it (with prior-PO fallback) inside `reversePurchaseFromStock` in `src/lib/stock-movement-helper.ts` |
| Item 2 — Inventory movement modal labels & validation | done | Added visible `*` labels (`htmlFor`) and inline `fieldErrors` under warehouse, product, and quantity in `src/app/(dashboard)/inventory/page.tsx` |
| Item 3 — Warehouse archive (`PATCH`) & archived filter | done (migration + code) | Added `Warehouse.isActive` (`20261207133000_warehouse_is_active`), `PATCH /api/warehouses/[id]`, `isActive: true` default in `GET /api/warehouses` & `GET /api/inventory?catalog=true`, and archive/restore + filter UI in `src/app/(dashboard)/warehouses/page.tsx` |
| Item 4 — Raw cuid in settlements reference | done | Added `formatSettlementRef` & `formatSettlementReason` in `src/app/(dashboard)/settlements/page.tsx` |
| Item 5 — English `Loading...` messages | verified | `machines`, `service-requests`, `engineers`, and `expenses` all use `t("common.loading")` (`"جاري التحميل..."`) |

## Build a1dc8107 fixes progress

| Task | Status | Notes |
|---|---|---|
| P1-1 — Paid/trade-in sale delete `INTERNAL_ERROR` | done | Added `{ maxWait: 10000, timeout: 60000 }`, clamped trade-in `PURCHASE_IN` stock reversal to available >= 0, and handled `TreasuryError` / `errorResponse` in `src/app/api/sales/[id]/route.ts` |
| P1-2 — `EMPLOYEE` off-page actions (`114` -> `2`) | done (DB + guard) | Trimmed 112 off-page/non-view actions for `EMPLOYEE` in DB (now `2` pages, `2` view actions); verified `PUT /api/roles/[id]/permissions` clears off-page actions |
| P1-3 — 6 unmapped routes in `route-access.ts` | done | Mapped `/`, `/dashboard`, `/notifications` to `"dashboard"`, declared `/guides` & `/unauthorized` in `PUBLIC_AUTHENTICATED_ROUTES` |
| P2-4 — `EMPLOYEE` & `HR_MANAGER` Arabic labels in `/users` | done | Imported `ROLES` & `ROLE_LABELS_AR` in `src/app/(dashboard)/settings/page.tsx` and added badge styles for all 9 roles |
| P2-5 — Matrix UI clarity for `IRREDUCIBLE_ROLES` | done | Marked `IRREDUCIBLE_ROLES` (`GENERAL_MANAGER`, `ACCOUNTANT`, `COMPANY_MANAGER`) read-only with Arabic status banner in `RolesPermissionsPage.tsx` |
| P2-6 — HR departments Arabic names | done (DB + validation) | Backfilled Arabic `nameAr` on remaining English `Department` rows in DB and required `nameAr` in `hr/departments/page.tsx` |
| P2-7 — Error catalog codes & hints | done | Added `DUPLICATE_PURCHASE_INVOICE`, `PRODUCT_COMPANY_MISMATCH`, `COMPANY_REQUIRED_FOR_RECEIVE`, `DRAFT_CANNOT_BE_PAID`, `NO_COMPANY_TREASURY` to `src/lib/error-catalog.ts` |
| P2-8 — PO `DRAFT` + `CASH` silent drop | done | Rejected `DRAFT`/`CANCELLED` + `CASH`/`paidAmount > 0` with `DRAFT_CANNOT_BE_PAID` in `POST /api/purchases` and defaulted new `DRAFT` form to `CREDIT` in `purchases/page.tsx` |
| P2-9 — `FormModal` focus trap & `aria-labelledby` | done | Added focus trap (`Tab`/`Shift+Tab`), initial focus, focus restoration, and `aria-labelledby` in `src/components/FormModal.tsx` |
| P3-10 & 11 — `/error-reports` Arabic codes/paths & `DateTimeCell` | done | Mapped error codes & paths to Arabic labels and used `DateTimeCell` in `src/app/(dashboard)/error-reports/page.tsx` |
| P3-12 — Product delete pre-check & Arabic archive message | done | Added `GET /api/products/[id]` usage check, Arabic archive message on `DELETE`, and pre-confirm warning in `src/app/(dashboard)/products/page.tsx` |
| P3-14 — Inventory `ZERO_STOCK` vs `INSUFFICIENT_STOCK` | done | Distinguished `ZERO_STOCK` (`available === 0`) vs `INSUFFICIENT_STOCK` (`available < quantity` with both numbers) in `src/app/api/inventory/route.ts` |

## Remaining tasks (post-a1dc810) progress

| Task | Status | Notes |
|---|---|---|
| 1 — Hide English second line in `/hr/departments` | done | Updated departments & job titles table cells in `src/app/(dashboard)/hr/departments/page.tsx` to show Arabic only in RTL (`dir === "rtl"`) |
| 2 — Clean remaining `تيست ١` DB records | done (DB backed up) | Backed up to `scratch/db-backup-remaining-test-2026-12-07.json` and deleted `cmxd2mgfg000008lafhs6pbex`, `cmxd39zcb000608l8bqp6rrpq`, `cmxd95bgv000007l70mnk51w9`, `cmxd2mhyd000208lajphmara8` + linked txs/treasuries/warehouses; verified 3 real companies, 6 treasuries (`-132,640`), 77 real users |

## Build d4069de fixes progress

| Task | Status | Notes |
|---|---|---|
| 1 — Users list company isolation | done | Applied `companyScopeFilter` in `GET /api/users` (`src/app/api/users/route.ts`) |
| 2 — Customer company ownership | done (migration + code) | Added `Customer.companyId` (`20261208104500_customer_company_id`), backfilled single-ledger customers, removed `{ ledgers: { none: {} } }` fallback for company-scoped callers, and saved `companyId` in `POST /api/customers` |
| 3 — Guides `مين بيشوف إيه؟` section | done | Added `who-sees-what` guide entry in `src/lib/guides-content.ts` |
| 4 — GM deletion & test GM cleanup | done (DB + code) | Allowed deleting/editing another `GENERAL_MANAGER` unless last active (`409 LAST_GENERAL_MANAGER`) in `src/app/api/users/[id]/route.ts`, surfaced delete error toast in `settings/page.tsx`, and deleted leftover test GM `cmxefuc5v000008ktl994uwdn` (`01000000204`) |
| 5 — Sidebar permissions sync | done | Removed `pages.add(action.page.key)` implication in `loadRolePermissions` (`src/lib/permissions-server.ts`) |
| 6 — Block `/users` UI for non-admin roles | done | Guarded `src/app/(dashboard)/settings/page.tsx` with `isRolesAdminRole` redirect to `/unauthorized` and `PrinterLoader` |
| 7 — Company isolation on 5 screens | done | Applied `companyScopeFilter` to `GET /api/products`, `GET /api/warehouses`, `GET /api/suppliers`, `GET /api/trade-ins` (plus `GET /api/customers` in Task 2) |
| 8 — Customers `NaN` balance display | done | Added `safeNum` finite guard for `totalDebt`, `remainingDebt`, and `ledger.balance` in `src/app/(dashboard)/customers/page.tsx` |

## Live QA follow-up (d4069de, Dec 8) progress

| Task | Status | Notes |
|---|---|---|
| P1-1 — `HR_MANAGER` treasury/purchases/sales/inventory access | done (DB + code) | Removed `"HR_MANAGER"` from `FULL_ACCESS_ROLES` and set `ROLE_PERMISSIONS.HR_MANAGER` to HR pages only in `src/lib/permissions.ts`; revoked 16 `RoleActionPermission` rows on `treasury`, `purchases`, `sales`, `inventory`, `inventorySettings` for `HR_MANAGER` in DB |
| P1-2 — Paid sale delete `ALREADY_REVERSED` (`SO-O3PMCBTF`) | done | Updated `reverseSaleTreasuryReceipts` in `src/lib/sales-treasury.ts` to skip receipts that already have a reversal voucher (`reversedTransactionId`) |
| P2-1 — GM deletion & `تيست ٢ - مدير عام` cleanup | done (DB + code) | Deleted `cmxefnvwd000208l9ig8e7rpj` (`01555000262`) from DB; `DELETE /api/users/[id]` allows deleting non-last GM and `settings/page.tsx` surfaces API error toast |
| P2-2 & P2-3 — Sidebar sync & Accountant `/api/users` / `/api/roles` | verified | `permissions-server.ts` no longer grants page view from off-page actions; `ROLES_ADMIN_ROLES` intentionally includes `ACCOUNTANT` per `roles-users-admin-guard.test.ts` |
| P2-4 — Sales form empty quantity validation | done | Added `qtyErrors` inline field validation (`"الكمية مطلوبة"`) + toast in `src/app/(dashboard)/sales/page.tsx` |
| P2-5 — Reversed returns delete button | verified | `returns/page.tsx` already renders `"حذف السجل (أثره المالي صفر)"` for `REJECTED` and `REVERSED` statuses |
| P2-6 — Purchase order modal DOM tab order | done | Reordered `purchases/page.tsx` PO form DOM to match visual flow: items/discount/shipping -> payment/treasury -> notes -> actions |
| P3-1 — Confirm dialog `aria-labelledby`, focus, `"رجوع"` label | done | Added `aria-labelledby="confirm-dialog-title"`, `Escape` & focus management, and `"رجوع"` secondary label for cancel confirmations in `src/components/UIProvider.tsx` |
| P3-2 — HR departments & `workshop-daily` `dd/mm/yyyy` dates | done | Verified `Department` rows are already 1 per `(companyId, name)` in DB; added shared `formatEgyptDateDDMMYYYY` in `src/lib/datetime.ts` and used it in `src/app/(dashboard)/workshop-daily/page.tsx` |
| P3-4 — Archived product (`T2STK02`) in active `/inventory` | done | Filtered `GET /api/inventory` to `product: { isActive: true }` and `warehouse: { isActive: true }` (unless `includeArchived=true`) plus `companyScopeFilter` |
