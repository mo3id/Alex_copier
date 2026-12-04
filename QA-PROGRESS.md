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
