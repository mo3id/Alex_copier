# ERP round 3 task tracker

Source: `opencode-round3-prompt-bfbed061.md.txt` and `erp-round3-results-3aac1fdb.md.txt`.

Instructions from the source prompt are tracked here. No live data was changed; no payroll was run; roles and users were not modified. Items reported Fixed in the results file are not being changed unless regression checks reveal otherwise.

| Done | ID | Scope | Verification |
|---|---|---|---|
| [x] | T1 | N3-01: sales customer dropdown filters by selected company | 2026-12-03: sales now filters by customer ledger company IDs; focused test, TypeScript, lint, full suite (95 files / 1,944 tests), and production build pass. |
| [x] | T2 | QA-02 and N3-02: customer header count; inline customer inherits selected company and is selected | 2026-12-03: header sums company tabs without adding the all-customers tab twice; quick add now sends selected company through hidden companyId, auto-selects the created customer, and API persists its company ledger. 13 focused tests and TypeScript pass. |
| [ ] | T3 | N3-03: refresh affected lists after mutations | Pending |
| [ ] | T4 | QA-05: separate COGS and expenses; shipping counted once | Pending regression check |
| [ ] | T5 | QA-06: active contract value source and report | Pending source/data mapping review |
| [ ] | T6 | N3-06: reports net cash matches treasury source | Pending |
| [ ] | T7 | N3-04/05: department counts/title dedupe; payroll labels and lock rules | Pending |
| [ ] | T8 | QA-08/BUG-14/15: Arabic inline validation across forms | Pending regression check |
| [ ] | T9 | QA-09/10: missing i18n key and product title | Pending regression check |
| [ ] | T10 | N3-07/08/09 and R2-07: workshop day count, receipt SO reference, named customer delete dialog, centered modal | Pending |
| [ ] | T11 | Re-check earlier items reported Not re-checked and fix regressions | Pending |
| [ ] | T12 | Update guides; final full build, type check, lint, tests; commit and push | Pending |

## Release notes

- No task is pushed until all tasks and final checks are complete.
- T1 validation: `npx vitest run tests/lib/customer-company-tabs.test.ts`, `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`.
