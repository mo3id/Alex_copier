# Round 13 — known limitations and documented behaviours

Written for the client. These are the items from the round-13 work order that are
either a decision rather than a defect, or a behaviour that stays as it is on
purpose.

## 1. Treasury vouchers do not create journal entries (item 42)

Treasury receipts, payments, transfers and their reversals move cash and the
treasury balance, and they are audited. They do **not** post double-entry
journal lines, because the accounting module does not have a journal yet.

What that means in practice:

- the treasury balance and the cash-position report are the source of truth for
  cash;
- an accountant who needs journal entries writes them outside the system for
  now;
- when the journal is built, existing vouchers will need a one-off opening
  posting, which will be its own round.

This is a known limitation, not a defect: it is on the roadmap as its own round.

## 2. Two numbering formats exist, side by side (items 48 and 50)

Documents created after the numbering change look like `PO-2026-000002` and
`SO-2026-000007`. Documents created before it carry their old random reference,
for example `PO-ZHFDGVM0` or `SO-2Z4X130C`.

Both are kept on purpose:

- the old references are printed on invoices and contracts that the client has
  already sent to customers and suppliers, and they are what those documents
  cite back;
- renumbering them would break the link between the system and the paper.

So the rule is: **new documents are sequential, old documents keep the reference
they were issued with, and no third format is introduced.** The list screens
show whichever reference the record has; searching works with either.

Contracts follow the same rule for their number, and a contract's `value` is
allowed to be empty on old records — the reports say how many contracts actually
have a value entered instead of treating an empty value as zero.

## 3. Supplier payments on account settle the oldest open purchase order (item 47)

A payment made from the supplier screen without picking an order is applied to
the supplier's oldest open purchase order first (oldest order date, then oldest
created). The order's remaining drops by the payment, and the payment is linked
to that order.

A payment larger than that order's remaining settles the order in full; the rest
stays as an unallocated credit on the supplier, because one payment record can
point at one purchase order. If several orders need settling in one payment,
record separate payments.

Payments that existed before this change are not linked automatically. The
backfill script `scripts/backfill-supplier-payment-allocation.ts` replays the
policy over them; it is a dry run unless it is run with `--apply`, and running it
on live data is the owner's decision.

## 4. Customer debt figures are a permission, not part of the customer list (item 4)

`عرض ديون العملاء` / "View customer debts" is a separate permission from viewing
customers. A role without it sees the customer list, but not the debt cards, the
debt columns, the credit limit or the debt panel, and `/api/customers` leaves
those fields out of the response entirely (it does not send zeros).

After this ships, the permission has to be created in the database once:

```
npm run db:seed:rbac
```

The seeder is idempotent: it creates what is missing and never overwrites grants
that were already made from the roles screen. Until it runs, the new action fails
closed, so nobody sees debt figures.
