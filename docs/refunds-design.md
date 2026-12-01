# Refunds Design

Status: reflects the client decisions. Open items are marked `OPEN` below and collected in section 11.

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

## 4. Refund state changes

- A whole-sale refund takes effect immediately when the pharmacist confirms that the customer is still at the counter. The refund row is written as `completed`.
- The money-back is recorded against the completed refund.
- A held quarantine row is created for each returned batch line. Physical stock is recorded as returned, but remains held and not sellable until the owner releases it.
- The owner reviews every refund from a daily list and acknowledges each one with a note, following the flagged money-back review pattern. This review does not delay or reverse the refund.
- The owner releases held units to sellable stock or signs off expired units as destroyed.

## 5. Permissions

- The pharmacist requests and completes a refund with `sale.create`, including confirmation that the customer is still at the counter.
- The owner reviews and acknowledges refunds with `sale.refund`.
- The owner releases held quarantine units and signs off expired units as destroyed with `sale.refund`.

## 6. Quarantine and write-offs

- Quarantine states: `held`, `released` (owner), `destroyed` (owner sign-off, expired units only).
- Supplier returns and expired write-offs are stock leaving the shop. They are owner-approved stock-out movements, not quarantine.
- OPEN: stock-out approval rules for supplier returns are not decided (see section 11).

## 7. MoMo refunds

- The pharmacist enters the MoMo refund ID, the original MoMo ID, the time, and the medicine.
- The system matches only to a sale whose original MoMo reference is exactly that ID and which contains that medicine.
- No exact match: the entry is flagged for the owner. The system never guesses.
- Money-back is only accepted against an approved void or a completed whole-sale refund.

## 8. Daily cash reconciliation

- Expected cash = cash sales minus cash money-back, for the branch and the business day.
- The pharmacist enters the counted amount. The difference is stored and shown to the owner.
- OPEN: opening float. Not decided.

## 9. Stock movements

- A refund raises `quantity_on_hand` when the medicine is physically back, and creates a held quarantine row.
- New movement types need a check-constraint migration, following the 0018 lesson.

## 10. Control and risk

- The system cannot verify the customer left. The refund form requires the pharmacist to confirm "customer still at the counter."
- The owner report lists every refund with its time and pharmacist, so misuse is visible.

## 11. Open items

- OPEN: opening float for cash reconciliation.
- OPEN: stock-out approval rules for supplier returns.

## 12. Test plan

- Void before handover restores sellable stock once.
- Refund with handover creates held quarantine, not sellable stock.
- Allocation skips held units.
- Release makes units sellable once; expired units cannot be released.
- MoMo entry with no exact match is flagged, not linked.
- Money-back without an approved void or completed refund is flagged for the owner and changes no totals.
- Cash reconciliation shows the difference.
