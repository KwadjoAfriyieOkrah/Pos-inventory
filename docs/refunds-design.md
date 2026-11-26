# Refunds Design

Status: DRAFT, not approved. No code until the client decisions in section 9 are answered.

## 1. Scope v1

- Whole-sale refunds only.
- Partial and line-level refunds are out of scope.
- Cash refunds return the sale total, not the tendered amount.

## 2. Sellable stock

Define:

`sellable(batch) = quantity_on_hand - held quarantine units for that batch`

Only quarantine rows with status `held` subtract from sellable stock. `released` and `destroyed` rows do not subtract.

Every reader uses this one definition: sales allocation, stock value, low-stock, expiry totals, and dashboard counts. Each place that currently shows one count must show sellable and held separately:

- `src/server/data/sales.ts` allocation.
- `src/features/stock/status.ts:56`.
- `src/features/stock/StockScreen.tsx` lines 126 and 139.
- `src/features/dashboard/summary.ts:42`.
- `src/server/data/dashboard.ts:104`.
- `src/server/data/stock.ts:79` and `src/server/data/stock.ts:108`.

## 3. Data model (proposed, not yet migrated)

- Add a `refunds` table with `sale_id`, `branch_id`, `organization_id`, `status`, `reason`, `requested_by`, `approved_by`, timestamps, and append-only behavior like `sale_voids`.
- Add a `stock_quarantine` table with `refund_id`, `batch_id`, `branch_id`, `organization_id`, `quantity`, `status: held | released | destroyed`, `released_by`, and `decided_at`.
- Add these `stock_movements.movement_type` values: `refund_in`, `quarantine_release`, `quarantine_destroy`.
- Each new movement type needs a check-constraint migration, following the 0018 lesson.

## 4. State changes and money

- Request refund: cashier requests a whole-sale refund using `sale.create`.
- Approve refund: owner approves using `sale.refund`.
- Approval creates quarantine rows for the sold units and records a negative cash movement for cash refunds.
- No stock returns to sellable until release.
- Reject leaves stock and money unchanged.

## 5. Permissions

- Request uses `sale.create` with `requireBranch`.
- Approve uses `sale.refund`.
- Release uses a permission to be chosen; see section 9.
- Every decision writes an audit row.

## 6. Export impact

- Refunds, quarantine, and the new movement types must join the export restore set.
- Restore order must be parent-first.
- This work must be complete before any refund ships.

## 7. Known gaps

- A refund after the stock snapshot restores moves stock and money.
- The restore check must cover the new tables.

## 8. Test plan

- Refund request and approval.
- Allocation skips quarantined units.
- Release makes units sellable once.
- Destroy never makes units sellable.
- Reject leaves stock and money unchanged.
- Permissions deny cashier approval.

## 9. Client decisions

These are not ours to make; do not code around them:

- (a) May refunds be requested after the day closes?
- (b) Who releases quarantined stock: pharmacist, owner, or either?
- (c) Are expired returns destroyed, refunded, or held for review, and who signs off?
- (d) What does the drawer reconciliation look like for cash refunds?
- (e) Is a refund allowed for a MoMo sale, and how is the money returned?
