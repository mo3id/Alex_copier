# ERP round 3 task tracker

Source: `opencode-round3-prompt-bfbed061.md.txt` and `erp-round3-results-3aac1fdb.md.txt`.

Instructions from the source prompt are tracked here. No live data was changed; no payroll was run; roles and users were not modified. Items reported Fixed in the results file are not being changed unless regression checks reveal otherwise.

| Done | ID | Scope | Verification |
|---|---|---|---|
| [x] | T1 | N3-01: sales customer dropdown filters by selected company | 2026-12-03: sales now filters by customer ledger company IDs; focused test, TypeScript, lint, full suite (95 files / 1,944 tests), and production build pass. |
| [x] | T2 | QA-02 and N3-02: customer header count; inline customer inherits selected company and is selected | 2026-12-03: header sums company tabs without adding the all-customers tab twice; quick add now sends selected company through hidden companyId, auto-selects the created customer, and API persists its company ledger. 13 focused tests and TypeScript pass. |
| [x] | T3 | N3-03: refresh affected lists after mutations | 2026-12-03: data-change events now refetch subscribed pages even when optional background refresh is disabled or the page fetched recently; rapid events debounce to one request. Products/customer data fetches bypass cache, and successful mutations broadcast refresh events. Focused tests (15), touched-file lint, and TypeScript pass. |
| [x] | T4 | QA-05: separate COGS and expenses; shipping counted once | 2026-12-03: verified existing report implementation keeps goods cost, shipping and operating expenses in separate fields and subtracts shipping once. Report and purchase pricing acceptance tests pass (13 tests). |
| [x] | T5 | QA-06: active contract value source and report | 2026-12-03: traced value mapping through contract API, active-value card, and reports overview; stored values are used correctly. Current zero-valued records stay untouched; both summaries now say "no contract values entered" when all values are zero. 41 focused tests, TypeScript, and touched-file lint pass. |
| [x] | T6 | N3-06: reports net cash matches treasury source | 2026-12-03: report index now uses the same sum of active treasury current balances as the treasury page and labels it "Treasury balance". A regression test with divergent movements verifies the treasury figure is shown; 40 report/i18n tests pass. |
| [x] | T7 | N3-04/05: department counts/title dedupe; payroll labels and lock rules | 2026-12-03: departments API reports employees without departments and the page includes them in the reconciled total; job title lists deduplicate repeated names. Payroll paid-net card sums only disbursed runs; shared lock rule permits CALCULATED/APPROVED only and is enforced in UI/service. 23 focused tests, TypeScript, and touched-file lint pass. No payroll run was changed. |
| [x] | T8 | QA-08/BUG-14/15: Arabic inline validation across forms | 2026-12-03: all 55 application forms now bypass browser-native English bubbles; a shared submit/input validator renders Arabic errors under required, email, numeric range, pattern and length failures. Helper and dictionary parity tests pass; TypeScript passes. |
| [x] | T9 | QA-09/10: missing i18n key and product title | 2026-12-03: corrected sales select-company translations and mapped `/products` to its localized page title in the dashboard header; focused dictionary regression tests pass. |
| [x] | T10 | N3-07/08/09 and R2-07: workshop day count, receipt SO reference, named customer delete dialog, centered modal | 2026-12-03: clarified the empty weekly history state (total days remains the count of saved day rows), sale receipts now show SO references while reversal still recognizes both new references and legacy raw IDs, customer delete confirmation names the customer, and the shared confirmation is already centered at max-w-md. 56 focused tests, TypeScript, and touched-file lint pass. |
| [x] | T11 | Re-check earlier items reported Not re-checked and fix regressions | 2026-12-03: audited all listed items against current code and regression tests; fixed mojibake Arabic labels on the engineers page and added a regression test. Focused treasury/payroll/customer tests (48), touched-file lint, and TypeScript pass. Live browser re-check remains unavailable in this session; see T12 notes. |
| [ ] | T12 | Update guides; final full build, type check, lint, tests; commit and push | Pending |

## Release notes

- No task is pushed until all tasks and final checks are complete.
- T1 validation: `npx vitest run tests/lib/customer-company-tabs.test.ts`, `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`.

- Final gate 2026-12-04: 
px tsc --noEmit, 
pm run lint (0 errors, 77 existing warnings), 
pm test (100 files / 1,964 tests), and 
pm run build pass. Updated the sales receipt guide in Arabic and English. Live browser re-check unavailable; no live data changed.

- Final gate 2026-12-04: `npx tsc --noEmit`, `npm run lint` (0 errors, 77 warnings), `npm test` (100 files / 1,964 tests), and `npm run build` pass. Updated the sales receipt guide in Arabic and English. Live browser re-check unavailable; no live data changed.
