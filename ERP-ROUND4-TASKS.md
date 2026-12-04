# ERP Round 4 progress

Source files: `opencode-round4-prompt-b9c1e51c.md.txt` and `erp-round4-results-4957e6cb.md.txt`.

Progress is updated after each task. No live records are changed; no payroll runs are performed.

| Done | Task | Scope | Verification / notes |
|---|---|---|---|
| [x] | T1 | N4-01 service request save errors and customer sites/devices | 2026-12-04: form now validates customer/description, displays API/network errors, and closes only after successful save. Customer API already includes locations; machines are filtered by selected owner. Focused creation tests pass (2). Customer list refresh-on-open is tracked under T11. |
| [x] | T2 | N4-02 approve/reject and delete pending leave | 2026-12-04: verified approve/reject handlers report errors and reload the list; added permission and company-scoped DELETE for pending requests only, plus named confirmation in the UI. Updated HR permission regression coverage. Focused suite (39 tests), TypeScript, and touched-file lint pass. |
| [x] | T3 | N4-03 contracts company attribution, payment receipt and reversal | 2026-12-04: contracts now require company attribution and include it in lists/views/profitability reports. Initial and added collections post receipts; over-collection and collection reduction are blocked; termination/deletion reverse receipts transactionally. Report tests and TypeScript pass. |
| [x] | T4 | N4-04/07 return settlement posting and safe reverse/delete flow | 2026-12-04: simple and purchase returns link verified settlements to treasury vouchers; legacy order returns also post/reverse vouchers. Approved return reversals now undo inventory/ledger/treasury effects and delete in one transaction; purchase settlement deletion is scoped to its own return. Focused return tests pass. |
| [x] | T5 | N4-05 settlement verification | 2026-12-04: verify action requests treasury posting; verification, balance updates, and voucher posting remain atomic, with API errors shown in the form. |
| [x] | T6 | N4-06 workshop movement update, confirm and delete | 2026-12-04: edit uses the PATCH API; receipt and delete ask for named confirmation; mutations reload movement data. |
| [x] | T7 | N4-09 investor capital receipt and ownership/profit rule | 2026-12-04: initial and additional capital contributions post investor receipt vouchers; capital reductions are blocked without refund vouchers. Monthly profit accrual requires positive ownership, and create/update reject a missing ownership share when monthly profit is configured. Investor statement tests pass. |
| [x] | T8 | N4-10 dashboard/machines source consistency | 2026-12-04: machine status cards now count the full machine list, matching the dashboard instead of changing with table filters. |
| [x] | T9 | N4-11/13 named confirmations and contract dialog titles | 2026-12-04: contract termination is confirmed by contract number; edit/view titles show the contract number; machine, investor, customer, and workshop confirmations name their records/actions. |
| [x] | T10 | N4-12 readable sequential references and print statuses | 2026-12-04: printed sales/purchase/contract/return references are human-readable; return print status is localized. Existing contract/settlement references retain CTR-/STL- timestamp formats. Print security tests pass. |
| [x] | T11 | N4-14 customer dropdown refresh/server search | 2026-12-04: customer API returns the full ordered list (no page cap); customer-bearing create dialogs refetch on open, and returns load current company-scoped options. |
| [x] | T12 | N3-03 mutation refresh across listed pages | 2026-12-04: confirmed/refined mutation reloads and cross-page notifications for contracts, returns, machines, workshop, investors, settlements, and HR employees; returns now notify settlement/treasury listeners. |
| [x] | T13 | N4-15 header translation and employee page title | 2026-12-04: header language toggle uses translated keys already present in both locales; employees route now resolves to the HR employees title instead of the dashboard fallback. |
| [x] | T14 | Final full tests, type check, lint, build; commit and push | 2026-12-04: all 101 test files / 1,970 tests pass; TypeScript, touched-file ESLint, diff check, Prisma generation, and production build pass. Round 4 pushed to `main`. |

## Release notes

- Round 3 was pushed to `main` on 2026-12-04 (commit `bb0733f`).
- T1-T14 complete and pushed to `main` on 2026-12-04.
- Live browser re-check and deployment verification are not available in this workspace session.
- No production payroll, users, roles, or real business records are modified.
