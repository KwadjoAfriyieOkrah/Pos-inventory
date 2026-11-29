# Refunds Design

Status: reflects the client decisions. Open items are marked `OPEN` below and collected in section 10.

## 1. Scope

- Refunds are only allowed while the customer is still on the premises, on the same day as the sale.
- Whole-sale refunds only. Partial and line-level refunds are out of scope.
- Cash refunds return the sale total.
- Medicine taken off the premises cannot be refunded or returned.

## 2. Two paths

- Cancelled before handover: use the existing void. Stock returns to sellable at once, and money-back is recorded against the approved void.
- Handed over, customer still on the premises: use a refund. Money goes back to the customer, and stock goes to quarantine with status `held`.

## 3. Sellable stock

Definition:

`sellable(batch) = quantity_on_hand - held quarantine units for that batch`

- Only `held` quarantine units subtract from sellable stock; `released` units become sellable, and `destroyed` units do not.
- Released quarantine units become sellable.
- Expired units are never released. They go to owner sign-off for destruction.
- Readers to update, from the audit — sales allocation, stock value, low-stock, expiry totals, dashboard counts. Each shows sellable and held separately:
  - `src/server/data/sales.ts` (sales allocation)
  - `src/features/stock/status.ts:56`
  - `src/features/stock/StockScreen.tsx:126` and `src/features/stock/StockScreen.tsx:139`
  - `src/features/dashboard/summary.ts:42`
  - `src/server/data/dashboard.ts:104`
  - `src/server/data/stock.ts:79` and `src/server/data/stock.ts:108`

## 4. Quarantine and write-offs

- Quarantine states: `held`, `released` (manager), `destroyed` (owner sign-off, expired units only).
- Supplier returns and expired write-offs are stock leaving the shop. They are owner-approved stock-out movements, not quarantine.
- OPEN: stock-out approval rules for supplier returns are not decided (see section 10).

## 5. MoMo refunds

- The pharmacist enters the MoMo refund ID, the original MoMo ID, the time, and the medicine.
- The system matches only to a sale whose original MoMo reference is exactly that ID and which contains that medicine.
- No exact match: the entry is flagged for the owner. The system never guesses.
- Money-back is only accepted against an approved void or an approved whole-sale refund.

## 6. Daily cash reconciliation

- Expected cash = cash sales minus cash money-back, for the branch and the business day.
- The pharmacist enters the counted amount. The difference is stored and shown to the owner.
- OPEN: opening float. Not decided.

## 7. Permissions

- Request: `sale.create` with `requireBranch`.
- Approve refund and void money-back: `sale.refund` (owner).
- Release quarantine: OPEN — manager or owner, and which permission, is not decided.
- Expired sign-off: owner.

## 8. Stock movements

- A refund raises `quantity_on_hand` when the medicine is physically back, and creates a held quarantine row.
- New movement types need a check-constraint migration, following the 0018 lesson.

## 9. Control and risk

- The system cannot verify the customer left. The refund form requires the pharmacist to confirm "customer still at the counter."
- The owner report lists every refund with its time and pharmacist, so misuse is visible.

## 10. Open items

- OPEN: opening float for cash reconciliation.
- OPEN: release permission and who holds it (manager or owner, and which permission).
- OPEN: stock-out approval rules for supplier returns.

## 11. Test plan

- Void before handover restores sellable stock once.
- Refund with handover creates held quarantine, not sellable stock.
- Allocation skips held units.
- Release makes units sellable once; expired units cannot be released.
- MoMo entry with no exact match is flagged, not linked.
- Money-back without an approved void or refund is rejected.
- Cash reconciliation shows the difference.
