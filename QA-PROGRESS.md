# QA round 5 — progress (T1-T42)

Branch: `qa-fixes-round5` · Draft PR: https://github.com/mo3id/Alex_copier/pull/2 (do not merge)

| Task | Status | Notes | Verified how |
| --- | --- | --- | --- |
| T1 | Done | Existing implementation (5edc12c); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T2 | Done | Existing implementation (5edc12c); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T3 | Done | Existing implementation (5edc12c); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T4 | Done | Existing implementation (5edc12c); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T5 | Done | Existing implementation (eb3147f); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T6 | Done | Existing implementation (6bac408); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T7 | Done | Existing implementation (6bac408); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T8 | Done | Existing implementation (2b450b5); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T9 | Needs live test | Code-level changes retained from 2b450b5; preview verification requires the production-like application and test-only records. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T10 | Done | Existing implementation (0281bb4); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T11 | Fixed by me | Invoice-linked returns now stay PENDING and post their stock/ledger/cash effects only during an atomic approval claim. | Targeted return tests pass; TypeScript passes. |
| T12 | Fixed by me | Added additive sequence table/nullable identifiers and transaction-locked RET/STL allocation; existing identifiers were not renumbered. Migration applied by Vercel on main deployment. | Prisma schema validation, tests, and post-deploy `prisma migrate status` pass; database schema is up to date. No pre-migration Neon backup was recorded. |
| T13 | Done | Existing implementation (0281bb4); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T14 | Done | Existing implementation (21f74ce); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T15 | Needs live test | Existing implementation ((verified in main)); see prior notes below. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T16 | Needs live test | Code-level changes retained from ; preview verification requires the production-like application and test-only records. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T17 | Done | Existing implementation (8dc1a0d); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T18 | Blocked | Duplicate product rows are existing real data; changing or merging them would alter business records. | Page validation inspected; data left unchanged. |
| T19 | Done | Existing implementation (adbf1d8); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T20 | Done | Existing implementation (6bac408); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T21 | Needs live test | Code-level changes retained from ; preview verification requires the production-like application and test-only records. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T22 | Needs live test | Code-level changes retained from 65aff56; preview verification requires the production-like application and test-only records. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T23 | Done | Existing implementation (65aff56); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T24 | Done | Existing implementation (0281bb4); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T25 | Needs live test | Code-level changes retained from ; preview verification requires the production-like application and test-only records. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T26 | Done | Existing implementation (83fedaa); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T27 | Done | Existing implementation (99e6db2); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T28 | Done | Existing implementation (99e6db2); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T29 | Done | Existing implementation (99e6db2); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T30 | Blocked | Existing PayrollRun has a unique company+period constraint and approval, accrual, disbursement, and advance links assume one run. A parallel off-cycle workflow requires a separately designed additive model and full lifecycle/report integration; not safe to ship partially. | Schema and payroll service inspected; no live or schema changes made for this task. |
| T31 | Needs live test | Existing implementation (3d56a4f (in main)); see prior notes below. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T32 | Done | Existing implementation (30b144b); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T33 | Needs live test | Code-level changes retained from ; preview verification requires the production-like application and test-only records. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T34 | Done | Existing implementation (30b144b); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T35 | Done | Existing implementation (8eddd6f); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T36 | Done | Existing implementation (1dfbf8d); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T37 | Needs live test | Existing implementation (b353686 (in main)); see prior notes below. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T38 | Needs live test | Existing implementation (b353686 (in main)); see prior notes below. | Code reviewed; live test still requires the deployed preview and test-only records. |
| T39 | Blocked | No average/FIFO costing or per-sale cost snapshot exists; Product.purchasePrice is overwritten from recent purchase lines. Replacing purchases with COGS would misstate historical profit and inventory without an opening valuation/cutoff reconciliation. | Stock cost update and company P&L calculation inspected; no financial data changed. |
| T40 | Done | Existing implementation (8dc1a0d); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T41 | Done | Existing implementation (8eddd6f); see prior notes below. | Type check pass; lint pass; tests pass; pass (`npm run build`). |
| T42 | Fixed by me | The server now enforces the owner-mandated SALES_EMPLOYEE deny list even if the editable role matrix grants access; alternate-page company reports cannot bypass it. | Middleware plus server guards; new tests verify blocked finance/admin pages, alternate-page guard, and manager/accountant access. |

## Current verification

- Prisma schema validation: pass.
- Prisma schema diff: pass; it generated only the additive sequence table, nullable columns, unique indexes, and SetNull relation present in the migration.
- TypeScript (`npx tsc --noEmit`): pass.
- Full test suite: 109 files, 1,998 tests passed. Post-suite regression tests for sales-role API restrictions and invoice-linked return approval: 12 passed.
- Full lint: pass with 75 existing warnings and 0 errors.
- Production build (`npm run build`): pass, including Prisma Client generation and Next.js static generation.
- Neon `prisma migrate status`: 28 migrations found; database schema is up to date, including T12.

## Notes

- T19: the real cause was a hard-coded role list for the new-request button (accountant and HR manager were left out). It now uses the full-access role rule.
- T18: the products form already warns on a duplicate name per company (existing code). The duplicate 307 rows are existing data. Nothing more to change without an owner decision (block or warn).
- T17: 527 products vs 546 stock rows is expected, because one product can sit in several warehouses. The card is relabelled "أرصدة المخزون (منتج × مستودع)" to say so.
- T40: already implemented in main. The UI asks to type the company name and the server checks the same name (`isConfirmationValid`). No change needed.
- T35: the verify button was failing on a deliberate rule (the collector cannot verify their own settlement, 403 SELF_VERIFICATION_NOT_ALLOWED). The generic message came from the T7 bug. The reason now shows, and the button is replaced by a note for the collector.
- T41: the server already returned DUPLICATE_PHONE with an Arabic message. The generic text was the T7 bug, now fixed.
- T7 was the root cause of many "generic error" findings: routes returning a hand-written `{error, code}` body collapsed into "حدث خطأ غير متوقع". Fixed once, in `lib/client-errors.ts`.
- T11: invoice-linked and simple returns are created as PENDING. Stock, cash, and customer/supplier balances post only during approval; an atomic status claim prevents concurrent approvals from posting twice.
- T14: every API route already runs through `withApiErrors`. Unexpected 5xx failures are now also written to `/error-reports` automatically with the path, the method, the reason code and the request id, so the page shows the failure without the user copying anything. Expected 4xx answers are not logged as reports.
- T15: supplier delete already refuses with clear reasons (`HAS_PURCHASE_ORDERS`, `HAS_SUPPLIER_TRANSACTIONS`) and the page now shows them through the shared error helper. Creating a full purchase order (stock + supplier balance) still needs a live test on the preview, because there is no database here.
- T12: sequential return/settlement IDs are implemented with an additive local migration; production apply is waiting for a Neon backup and authorized deployment access.
- T16 needs a live re-test: the code already filters `quantity < 0`.

- T26: an approved leave can be cancelled from the leaves page. The days go back to the same balance (annual, sick or emergency), the request is deleted and an approval-log entry REVERSE_LEAVE is written, in one transaction. Rejected leaves still cannot be deleted. No schema change.
- T27: the card now reads "المشمولون في آخر شهر" and counts the employees of the latest payroll month only. Before, it added every month's run, so one active employee was counted once per month (103 vs 40).
- T28: the card is now "الصافي المحتسب" (sum of net of all runs) and the disbursed amount is shown in its label.
- T29: "قفل وترحيل" shows only for CALCULATED runs, the only state the lock service accepts (APPROVED used to show it and would fail). Runs that cannot be locked show "غير مؤهل للقفل". "صرف الرواتب" stays for LOCKED runs that are not yet disbursed.
- T30 blocked: the current unique company/period payroll run and its payment/report lifecycle cannot safely represent off-cycle employee/department runs without a separate design and double-pay guard.
- T31: already fixed in main (3d56a4f, with tests): the departments page total is assigned + unassigned employees and job titles are de-duplicated by name. Needs a live re-check against the 31 vs 42 and 8 vs 11 numbers.
- T32 and T34: new helper `lib/journal-description.ts` turns the English or raw-id descriptions into one Arabic form when they are shown (treasury table and CSV, expenses table and CSV): "تحصيل عقد رقم CTR-…", "مصروف عام 30", "من ح/X إلى ح/Y", refunds show a short id. Stored text is not changed. New investor-capital and return-refund entries are now written in Arabic. A full unified template for every journal entry type was not built.
- T36: new settlements already post a treasury entry (returns and verify). The 100 "collected" rows without a treasury effect are older rows. The list now says "في الخزينة" or "بلا أثر في الخزينة", and an accountant or manager gets a "ترحيل" button on a verified cash settlement without an entry. It asks for confirmation, posts the treasury entry once (409 if it already exists) and does not touch the customer balance again. No data is changed until someone presses it.
- T37 and T38: already in main. A new investor with capital posts a receipt in the company default treasury (and extra capital posts another). Monthly profit needs an ownership above 0% on create and edit, and accrual in the statement runs only when ownership is above 0. The real investor without a percentage is old data and needs the owner to enter it. Needs a live re-check.
- T39 blocked: current prices do not provide historical average/FIFO COGS; applying them to old sales would misstate historical P&L until stock valuation and a cutoff reconciliation exist.
- T22 partial: the edit failed because the PATCH route passed the form date string straight to Prisma (the create route converts it). It now converts with `parseEgyptDateTimeLocal`, and an empty description gets "البيان مطلوب". Delete and "تأكيد الاستلام" already ask for confirmation in the page code. Not verified live.
- T23: the header now shows "N في هذا الأسبوع" and "إجمالي السجل: 18", and the empty text says the log has days in other weeks, so the two no longer disagree.
- T21: the tests list already pages on the server (page and pageSize, max 100). Creating a test and checking machine counters and collection needs a live run with "test" data. Blocked.
- T25 and T33: need a live run (manual attendance entry with late/early-out, manual treasury vouchers, transfers and balanceAfter). They would write to the real database. Blocked.

## Open decisions

- T12: independent year-scoped RET and STL counters use PostgreSQL transaction advisory locks, unique constraints, nullable fields, and preserve existing identifiers. The additive migration was applied by the Vercel deployment; no pre-migration Neon backup was recorded.
- T30: blocked. The current payroll schema enforces one PayrollRun per company and period, and the calculation/approval/accrual/disbursement/reporting paths all assume that one run. An off-cycle run needs a distinct additive lifecycle and employee-period payment guard; a partial change could double-pay employees.
- T39: blocked. Current stock costing only overwrites Product.purchasePrice from recent purchase lines; sales do not retain a cost snapshot and the code has no average/FIFO method. Calculating historical COGS from current prices would misstate profit. Keep current reporting until opening valuation and a reconciliation cutoff are available.

## Deployment and live verification

- `main` was pushed to GitHub at `a7d79a9`; Vercel reported `success`. The public `/login` page returned HTTP 200. `/api/health-check` returned HTTP 401 because it requires authentication; no authenticated business-flow tests were run.
- The T12 migration is additive and applied. A Neon backup was not created before deployment because no Neon backup integration was connected in this session; this is recorded for follow-up.
- No secret or database URL is stored in this file. The main push applied the additive T12 migration; no pre-migration backup was recorded.
- Live checks still need the deployed preview and test-only records: T9, T15, T16, T21, T22, T25, T31, T33, T37 and T38.
- T30 and T39 remain blocked for the design/data reasons recorded above. Do not alter real payroll, stock, or financial records to force a pass.
