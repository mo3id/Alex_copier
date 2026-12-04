# QA round 6 progress

Branch: `qa-fixes-round6` (from main). PR into main, do not merge.
Demo login accounts stay until launch: remove them before launch.

| Task | Status | Commit | Type check | Lint | Tests | Build |
| --- | --- | --- | --- | --- | --- | --- |
| 1 Customer statement opens in-app dialog | done | c01d207 | pass | pass | pass | pass |
| 2 Service request save (role gate removed, whitelist, real error) | done (cause not reproduced live) | c01d207 | pass | pass | pass | pass |
| 2-b Delete invoice with collected receipt blocked; receipt reversal undoes paidAmount | done | c01d207 | pass | pass | pass | pass |
| 2-c VAT per-invoice rate, default 14, tax line | done | c01d207 | pass | pass | pass | pass |
| 3 Manual attendance Cairo day, workedMinutes | done (cause not reproduced live) | 983adc5 | pass | pass | pass | pass |
| 4 Sequential PO-YYYY-NNNNNN (additive migration) | done | 983adc5 | pass | pass | pass | pass |
| 5 PO number in statements | done | 983adc5 | pass | pass | pass | pass |
| 6 List refresh after mutations | done for sales (no-store fetch), purchases; payroll/treasury already notify | qa6 final | pass | pass | pass | pass |
| 7 Inventory negative filter | verified, already correct | - | pass | pass | pass | pass |
| 8 Job title counts merged | done | fc15f20 | pass | pass | pass | pass |
| 9 Stats skeleton while loading | done | fc15f20 | pass | pass | pass | pass |
| 10 Attendance NaN | done via 3 | 983adc5 | pass | pass | pass | pass |
| 11 Treasury supplier hint | done | fc15f20 | pass | pass | pass | pass |
| 12 Purchase form default DRAFT | done | c01d207 | pass | pass | pass | pass |
| 13 Arabic number direction mark stripped | done | fc15f20 | pass | pass | pass | pass |
| 14 Purchase delete dialog wording | done | qa6 final | pass | pass | pass | pass |
| 15 Treasury numbering note | done | qa6 final | pass | pass | pass | pass |
| 16 Employee label LTR; EMP-ADM-001 vs EMP-042 is seed data | partial: label fixed, seed data untouched | fc15f20 | pass | pass | pass | pass |
| 18 (not in list) | N/A | - | pass | pass | pass | pass |
| 19 Customer delete shows linked counts | done | fc15f20 | pass | pass | pass | pass |
| 20 PO time | done | fc15f20 | pass | pass | pass | pass |
| 21 Global VAT setting | blocked: needs settings migration; per-invoice rate done, global deferred | - | pass | pass | pass | pass |
| Payroll off-cycle run (one employee/department, excludes monthly-run employees; migration adds PayrollRun.scopeKey) | done | qa6 final | pass | pass | pass | pass |
| Investor 0% ownership allowed with warning | done | qa6 final | pass | pass | pass | pass |
| Off-cycle payroll UI (button, scope picker, preview, confirm) + guide | done | qa6 ui | pass | pass | pass | pass |
