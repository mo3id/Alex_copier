# ERP Round 4 progress

Source files: `opencode-round4-prompt-b9c1e51c.md.txt` and `erp-round4-results-4957e6cb.md.txt`.

Progress is updated after each task. No live records are changed; no payroll runs are performed.

| Done | Task | Scope | Verification / notes |
|---|---|---|---|
| [x] | T1 | N4-01 service request save errors and customer sites/devices | 2026-12-04: form now validates customer/description, displays API/network errors, and closes only after successful save. Customer API already includes locations; machines are filtered by selected owner. Focused creation tests pass (2). Customer list refresh-on-open is tracked under T11. |
| [x] | T2 | N4-02 approve/reject and delete pending leave | 2026-12-04: verified approve/reject handlers report errors and reload the list; added permission and company-scoped DELETE for pending requests only, plus named confirmation in the UI. Updated HR permission regression coverage. Focused suite (39 tests), TypeScript, and touched-file lint pass. |
| [ ] | T3 | N4-03 contracts company attribution, payment receipt and reversal | Pending |
| [ ] | T4 | N4-04/07 return settlement posting and safe reverse/delete flow | Pending |
| [ ] | T5 | N4-05 settlement verification | Pending |
| [ ] | T6 | N4-06 workshop movement update, confirm and delete | Pending |
| [ ] | T7 | N4-09 investor capital receipt and ownership/profit rule | Pending |
| [ ] | T8 | N4-10 dashboard/machines source consistency | Pending |
| [ ] | T9 | N4-11/13 named confirmations and contract dialog titles | Pending |
| [ ] | T10 | N4-12 readable sequential references and print statuses | Pending |
| [ ] | T11 | N4-14 customer dropdown refresh/server search | Pending |
| [ ] | T12 | N3-03 mutation refresh across listed pages | Pending |
| [ ] | T13 | N4-15 header translation and employee page title | Pending |
| [ ] | T14 | Final full tests, type check, lint, build; commit and push | Pending |

## Release notes

- Round 3 was pushed to `main` on 2026-12-04 (commit `bb0733f`).
- T1 and T2 implementation complete locally; next push will include this verified batch.
- Live browser re-check and deployment verification are not available in this workspace session.
- No production payroll, users, roles, or real business records are modified.
