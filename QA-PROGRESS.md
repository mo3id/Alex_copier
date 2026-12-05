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
