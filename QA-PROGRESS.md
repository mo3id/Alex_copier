# QA round 5 — progress (T1-T42)

Branch: `qa-fixes-round5` · Draft PR: https://github.com/mo3id/Alex_copier/pull/2 (do not merge)

| Task | Status | Commit | Type check | Lint | Tests | Build |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | done | 5edc12c | pass | pass | pass | not run locally (OOM), Vercel preview |
| T2 | done | 5edc12c | pass | pass | pass | not run locally (OOM), Vercel preview |
| T3 | done | 5edc12c | pass | pass | pass | not run locally (OOM), Vercel preview |
| T4 | done | 5edc12c | pass | pass | pass | not run locally (OOM), Vercel preview |
| T5 | done | eb3147f | pass | pass | pass | not run locally (OOM), Vercel preview |
| T6 | done | 6bac408 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T7 | done | 6bac408 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T8 | done | 2b450b5 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T9 | done | 2b450b5 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T10 | done | 0281bb4 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T11 | done | 21f74ce, 856fb76 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T12 | hold |  |  |  |  |  |
| T13 | done | 0281bb4 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T14 | done | 21f74ce | pass | pass | pass | not run locally (OOM), Vercel preview |
| T15 | done | (verified in main) | pass | pass | pass | not run locally (OOM), Vercel preview |
| T16 | blocked |  |  |  |  |  |
| T17 | done | 8dc1a0d | pass | pass | pass | not run locally (OOM), Vercel preview |
| T18 | blocked |  |  |  |  |  |
| T19 | done | adbf1d8 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T20 | done | 6bac408 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T21 | blocked | | | | | needs live test |
| T22 | partial | 65aff56 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T23 | done | 65aff56 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T24 | done | 0281bb4 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T25 | blocked | | | | | needs live test |
| T26 | done | 83fedaa | pass | pass | pass | not run locally (OOM), Vercel preview |
| T27 | done | 99e6db2 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T28 | done | 99e6db2 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T29 | done | 99e6db2 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T30 | partial | 99e6db2 | pass | pass | pass | not run locally (OOM), Vercel preview |
| T31 | done | 3d56a4f (in main) | pass | pass | pass | not run locally (OOM), Vercel preview |
| T32 | done | 30b144b | pass | pass | pass | not run locally (OOM), Vercel preview |
| T33 | blocked | | | | | needs live test |
| T34 | done | 30b144b | pass | pass | pass | not run locally (OOM), Vercel preview |
| T35 | done | 8eddd6f | pass | pass | pass | not run locally (OOM), Vercel preview |
| T36 | done | 1dfbf8d | pass | pass | pass | not run locally (OOM), Vercel preview |
| T37 | done | b353686 (in main) | pass | pass | pass | not run locally (OOM), Vercel preview |
| T38 | done | b353686 (in main) | pass | pass | pass | not run locally (OOM), Vercel preview |
| T39 | partial | 1dfbf8d | pass | pass | pass | not run locally (OOM), Vercel preview |
| T40 | done | 8dc1a0d | pass | pass | pass | not run locally (OOM), Vercel preview |
| T41 | done | 8eddd6f | pass | pass | pass | not run locally (OOM), Vercel preview |
| T42 | done | 5edc12c | pass | pass | pass | not run locally (OOM), Vercel preview |

## Notes

- T19: the real cause was a hard-coded role list for the new-request button (accountant and HR manager were left out). It now uses the full-access role rule.
- T18: the products form already warns on a duplicate name per company (existing code). The duplicate 307 rows are existing data. Nothing more to change without an owner decision (block or warn).
- T17: 527 products vs 546 stock rows is expected, because one product can sit in several warehouses. The card is relabelled "أرصدة المخزون (منتج × مستودع)" to say so.
- T40: already implemented in main. The UI asks to type the company name and the server checks the same name (`isConfirmationValid`). No change needed.
- T35: the verify button was failing on a deliberate rule (the collector cannot verify their own settlement, 403 SELF_VERIFICATION_NOT_ALLOWED). The generic message came from the T7 bug. The reason now shows, and the button is replaced by a note for the collector.
- T41: the server already returned DUPLICATE_PHONE with an Arabic message. The generic text was the T7 bug, now fixed.
- T7 was the root cause of many "generic error" findings: routes returning a hand-written `{error, code}` body collapsed into "حدث خطأ غير متوقع". Fixed once, in `lib/client-errors.ts`.
- T11: a return is now created as `PENDING` and posts nothing. Stock, cash, settlement and the customer/supplier balance move on approval (`PUT /api/returns/[id]` status APPROVED), and "عكس الاعتماد" puts them back by rejecting it. Order-linked returns (created from a sales invoice) still post on creation, because their posting logic is different and needs its own review.
- T14: every API route already runs through `withApiErrors`. Unexpected 5xx failures are now also written to `/error-reports` automatically with the path, the method, the reason code and the request id, so the page shows the failure without the user copying anything. Expected 4xx answers are not logged as reports.
- T15: supplier delete already refuses with clear reasons (`HAS_PURCHASE_ORDERS`, `HAS_SUPPLIER_TRANSACTIONS`) and the page now shows them through the shared error helper. Creating a full purchase order (stock + supplier balance) still needs a live test on the preview, because there is no database here.
- T12 stays on hold until the owner agrees to a Neon migration (it needs a counter table or new columns for sequential numbers).
- T16 needs a live re-test: the code already filters `quantity < 0`.

- T26: an approved leave can be cancelled from the leaves page. The days go back to the same balance (annual, sick or emergency), the request is deleted and an approval-log entry REVERSE_LEAVE is written, in one transaction. Rejected leaves still cannot be deleted. No schema change.
- T27: the card now reads "المشمولون في آخر شهر" and counts the employees of the latest payroll month only. Before, it added every month's run, so one active employee was counted once per month (103 vs 40).
- T28: the card is now "الصافي المحتسب" (sum of net of all runs) and the disbursed amount is shown in its label.
- T29: "قفل وترحيل" shows only for CALCULATED runs, the only state the lock service accepts (APPROVED used to show it and would fail). Runs that cannot be locked show "غير مؤهل للقفل". "صرف الرواتب" stays for LOCKED runs that are not yet disbursed.
- T30 partial: calculating now always asks for explicit confirmation naming the month. For the current or a future month the dialog warns that the month is unfinished, but lets the user continue (follows the soft-validation decision of Dec 1, warn not block). NOT done: employee/department scope. A payroll run is unique per company and month, so a partial run needs an owner decision on how it merges with the full run.
- T31: already fixed in main (3d56a4f, with tests): the departments page total is assigned + unassigned employees and job titles are de-duplicated by name. Needs a live re-check against the 31 vs 42 and 8 vs 11 numbers.
- T32 and T34: new helper `lib/journal-description.ts` turns the English or raw-id descriptions into one Arabic form when they are shown (treasury table and CSV, expenses table and CSV): "تحصيل عقد رقم CTR-…", "مصروف عام 30", "من ح/X إلى ح/Y", refunds show a short id. Stored text is not changed. New investor-capital and return-refund entries are now written in Arabic. A full unified template for every journal entry type was not built.
- T36: new settlements already post a treasury entry (returns and verify). The 100 "collected" rows without a treasury effect are older rows. The list now says "في الخزينة" or "بلا أثر في الخزينة", and an accountant or manager gets a "ترحيل" button on a verified cash settlement without an entry. It asks for confirmation, posts the treasury entry once (409 if it already exists) and does not touch the customer balance again. No data is changed until someone presses it.
- T37 and T38: already in main. A new investor with capital posts a receipt in the company default treasury (and extra capital posts another). Monthly profit needs an ownership above 0% on create and edit, and accrual in the statement runs only when ownership is above 0. The real investor without a percentage is old data and needs the owner to enter it. Needs a live re-check.
- T39 partial: the companies page now shows "تكلفة المشتريات" and "المصروفات التشغيلية" as separate cards and rows. Net profit math is unchanged: purchases are still subtracted in full as a cost, because treating them as stock (asset) needs an inventory valuation and an owner decision.
- T22 partial: the edit failed because the PATCH route passed the form date string straight to Prisma (the create route converts it). It now converts with `parseEgyptDateTimeLocal`, and an empty description gets "البيان مطلوب". Delete and "تأكيد الاستلام" already ask for confirmation in the page code. Not verified live.
- T23: the header now shows "N في هذا الأسبوع" and "إجمالي السجل: 18", and the empty text says the log has days in other weeks, so the two no longer disagree.
- T21: the tests list already pages on the server (page and pageSize, max 100). Creating a test and checking machine counters and collection needs a live run with "test" data. Blocked.
- T25 and T33: need a live run (manual attendance entry with late/early-out, manual treasury vouchers, transfers and balanceAfter). They would write to the real database. Blocked.

## How to continue

1. Copy the vault entry "GitHub token Alex_copier" to a file with `tools vault write-file`, then push with a `GIT_ASKPASS` script. Never change the git remote.
2. `npm ci` in the clone, then `npx tsc --noEmit`, `npx eslint src tests`, `npx vitest run` as separate calls (each takes 1-1.5 min). `next build` runs out of memory locally, so the Vercel preview is the build check.
3. One task at a time, update its row here, and only then move on.
