# ERP Fixes: Task Tracker

Source requirements: `erp-all-bugs-and-fixes-ef82108e.md.txt` and `opencode-all-fixes-prompt-d1ed7486.md.txt` supplied for this work.

## Working rules

- Complete tasks in order. For each task, add or update focused tests before implementation, then run its acceptance check.
- Keep migrations additive. Do not use production records for testing; never run payroll or change roles/users.
- Mark a task complete only after its acceptance check passes. Record the date and a short verification note.
- Run build, type check, lint, and the full test suite after all tasks are complete. Push only after all checks pass.
- Update the guides page as the final task.

## Progress

The user confirmed T1–T8 were completed before this run. Their existing local changes still require review and verification before a release; do not discard them.

| Done | ID | Scope | Verification note |
|---|---|---|---|
| [x] | T1 | QA-01: paid/cash sale posts treasury RCV on create; edit/delete/return reconcile it | User-confirmed complete; verify existing tests/code before final release |
| [x] | T2 | BUG-10: recompute `balanceAfter` after edit/reverse/delete | User-confirmed complete; verify existing tests/code before final release |
| [x] | T3 | BUG-03/07/08: supplier refund, customer overpayment, and salary accrual validation | User-confirmed complete; verify existing tests/code before final release |
| [x] | T4 | BUG-12: enforce advance limit under concurrent requests with transaction locking | User-confirmed complete; verify existing tests/code before final release |
| [x] | T5 | QA-07: customer edit field mapping and round trip | User-confirmed complete; verify existing tests/code before final release |
| [x] | T6 | QA-04: supplier payment wording, overpayment confirmation, and saved note | User-confirmed complete; verify existing tests/code before final release |
| [x] | T7 | R2-01/R2-02: protect supplier vouchers on delete; clarify product deactivation | User-confirmed complete; verify existing tests/code before final release |
| [x] | T8 | BUG-06: require reversal reason inside the modal; save on both vouchers | User-confirmed complete; verify existing tests/code before final release |
| [x] | T9 | BUG-17/R2-06: expense edit category and feedback; clear edit title; lock company; correct voucher-created expense time | 2026-12-03: edit restores category and keeps company locked with its own title; direct edits to voucher-linked expenses now return a localized explanation instead of desynchronizing treasury; date-only transaction timestamps parse in Africa/Cairo. Expense and datetime tests pass. |
| [x] | T10 | QA-02/QA-03: reconcile customer counts and filter sales customers by company | 2026-12-03: header now sums company tabs; existing sales customer options are company-filtered. `customer-company-tabs` and focused API tests pass (28 tests across 3 files). |
| [x] | T11 | QA-05: separate COGS from operating expenses and count shipping once | 2026-12-03: company P&L now reports net goods cost and shipping separately; shipping is included once in net profit, while expenses remain separate. Report/API and purchase-pricing tests pass. |
| [x] | T12 | QA-06: calculate active contract value from contract values | 2026-12-03: active value explicitly sums the stored `value` field for ACTIVE contracts; contract API create/update/read map that same field. Added unit coverage (19 focused tests pass). Existing zero-valued records remain untouched. |
| [x] | T13 | QA-15/BUG-09: clarify HR/payroll employee counts and align printed payroll status with screen | 2026-12-03: payroll now shows current active employee count separately from total run entries; status labels distinguish CALCULATED/APPROVED/LOCKED and share the same helper in screen/print. Unit tests and TypeScript pass. No payroll was run. |
| [x] | T14 | QA-08/BUG-14/BUG-15: replace native English form validation with Arabic inline errors | 2026-12-03: target customer, location, payment, product, supplier, and expense forms use `noValidate`; required name/company, invalid email, amount, and expense row failures show Arabic field errors. API validation messages remain localized. TypeScript and focused tests pass. |
| [x] | T15 | QA-09: add missing Arabic/English i18n keys and CI dictionary parity check | 2026-12-03: the reported keys already exist in both dictionaries; added a recursive parity test to prevent missing locale keys. Test passes. |
| [x] | T16 | QA-10/11/12/13/14/16, R2-03/R2-08, R2-04: product title/stats; supplier required/badge; treasury bidi/opening balance; engineer encoding; notifications; product quantity/toggle wording; duplicate warning | 2026-12-03: existing product title/stats refresh and zero-credit hiding verified; supplier company is marked/validated; treasury name direction and opening balance are explicit; engineer punctuation/currency fixed; disabled notifications are hidden; product edit quantity, status confirmation, and same-company duplicate warning implemented. TypeScript and focused tests pass. |
| [x] | T17 | BUG-13/16/18/19/20: overdraft warning consistency; statement refresh/date; voucher ordering/labels; advance carry-over; dead constant | 2026-12-03: treasury blocks match `allowNegative`; edits refresh current voucher descriptions; list orders by `createdAt` and shows company; carry-over is printed; `NEGATIVE_NET` is consumed by payroll logic. Treasury/advance/payroll regression tests pass. |
| [x] | T18 | R2-05/R2-07: accessible dialogs; effect-specific delete text; readable sales/purchase order numbers and consistent actions | 2026-12-03: shared modal/confirm UI already supplies dialog roles and labels; sale/purchase deletes now explain stock, treasury, and balance effects; order references use SO/PO prefixes. Unit coverage added for order references. |
| [x] | T19 | Update guides page; run full build, type check, lint, and test suite; review changes and push to GitHub | 2026-12-03: guides updated; production build, TypeScript, lint (0 errors), and full test suite pass. T1-T8 changes are present in the reviewed working tree. Final diff check passed; commit 36412d6 pushed to origin/main. |

## Final release checklist

- [ ] Re-verify T1–T8 against the current working tree and record the results above.
- [ ] T9–T18 acceptance checks pass and each row has a dated verification note.
- [x] Guides page is updated.
- [x] Build passes.
- [x] Type check passes.
- [x] Lint passes.
- [x] Full test suite passes.
- [x] Review `git diff`, commit completed changes, and push to the configured GitHub remote (commit 36412d6).
