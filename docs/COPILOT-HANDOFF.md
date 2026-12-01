Read it top to bottom before running anything. Your job is to finish the system safely, test it manually with the owner's steps, and never ship unreviewed code to the live site.

0. What is verified right now
Item	State
origin/demo	bb500f8 (export now covers the new tables)
Local HEAD	f29091a (refund work: reuses sale_voids, quarantine release/destroy, migration 0023). Not pushed. Not reviewed.
Live code expectation	1a28777 features. Render status for bb500f8 is unknown, so ask the user to check it
pos_dev ledger	25
pos_demo (Neon) ledger	25. Migrations 0023 and 0024 were applied by hand, outside any commit
sale_voids.kind default on pos_demo	NULL (verified)
Insert paths in live sale-void.ts (1a28777 and bb500f8)	Do not set kind (verified)
sale-void tests at f29091a	19 of 19 pass
Untracked junk	check-ledger.mjs. Never commit it. Delete it or add it to .gitignore
1. Urgent: live void requests are probably failing

Migration 0024 removed the default on sale_voids.kind. The live void code doesn't set kind, so the insert hits a not-null violation. Fix it at the database level. The live code doesn't need to change.

Steps:

Read db/schema/sale-voids.ts. On the kind column, add .default("void"). Change nothing else.
Run npx drizzle-kit generate. The new SQL must be exactly ALTER TABLE "sale_voids" ALTER COLUMN "kind" SET DEFAULT 'void';. If it contains anything else, stop.
Run npm run test:db:reset, then npx vitest run. The sale-void tests must pass.
Apply locally: npm run db:migrate with DATABASE_URL pointing at pos_dev. The ledger should read 26.
The user applies it to Neon by hand. Copilot never prints the connection string:
$neon = (Get-Content .env.local | Where-Object { $_ -match '^NEON_DEMO_URL=' }) -replace '^NEON_DEMO_URL=', ''
$env:DATABASE_URL = $neon
npm run db:migrate
Remove-Item Env:DATABASE_URL
Verify with a temporary .mjs file that reads NEON_DEMO_URL and prints the ledger count and kind default. Expect 26 and 'void'. Delete the file afterward.
On localhost, sign in as the cashier, request a void on a sale from today, and confirm it saves as pending_approval.

Don't create test voids on the live site. The 0025 SQL is committed with the schema change once the refund work is reviewed. Don't push f29091a just to deliver this fix.

2. Rules for every change
Gate before every commit. Every file a commit imports must exist in HEAD. Check with git --no-pager show HEAD:<path>. A missing import broke a Render build once.
Raw output, not summaries. Use echo "X_EXIT=$LASTEXITCODE" after each command. Run commands one at a time. Judge by exit code, not by red text, because PowerShell wraps npm's stderr notices.
No top-level await in scripts run through tsx. Wrap them in async function main().
One change per commit. Never commit .env*, node_modules, or exports/.
Migrations: never edit one that has run. Write a new one. Read the generated SQL before applying. Any ALTER on an existing table needs a stated reason. Migrations and the code that needs them go in the same commit.
pos_demo gets migrations by hand, before any push that needs them. Set DATABASE_URL from NEON_DEMO_URL for the session only, run the migration, clear it, and check the ledger count before and after.
Money: formatPesewas is strict (non-negative). Use formatSignedPesewas for net, expected cash, and differences.
Dates: use accraToday(). Money-back entries must be dated today. Cash counts are one per day, today only.
Tests run only on pos_test, enforced by config. Integration files run one at a time, because they install failure triggers on shared tables.
Permissions: cashier has sale.create and report.view_branch. Owner has sale.void, sale.refund, and the reports. Check permissions in server actions with requireBranch. Never in forms.
Never paste or write connection strings, passwords, registration codes, or API keys into chat or files.
Earlier summaries from agents were wrong several times. If an agent reports "all passed," ask for the summary lines and exit codes.
3. Client decisions (recorded; don't re-ask)
No cash float. Expected drawer cash = cash sale totals (not tendered) minus matched cash money-backs.
Pharmacist sees expected cash before counting. Owner sees the difference.
Cancelled before handover = void. Stock returns to sellable.
Medicine that has left the premises cannot be refunded or returned.
Handed over, customer still on premises, same day, whole sale = refund. Money goes back. Stock goes to quarantine, held and not sellable.
The owner is the manager. The owner releases quarantined stock and signs off expired units. Use sale.refund for both.
MoMo refunds are entered by the pharmacist (refund ID, original MoMo ID, time, medicine, amount). Exact match links to the sale. No match is flagged for the owner, and totals don't change.
Owner review of flagged entries is an acknowledgement with a note, and it changes no money. Built and working.
The owner runs 2 to 3 pharmacies. The owner needs an assignment per branch. Check this against real data.
Staff onboarding uses email invitations sent by the owner, with the staff member choosing their own password. Brevo was chosen (see section 6).
4. The refund build

Design: docs/refunds-design.md, sections 2 to 5 and 11.

Already in the database (applied on both databases):

Migration 0023: sale_voids.kind ('void' or 'refund') and confirmed_at_counter. stock_quarantine.refund_id referencing sale_voids(id, branch_id). Constraints: refund rows must be completed with decision_for null, and must have confirmed_at_counter true.
Migration 0024: removed the default on kind. Fixed by section 1.

Conflict to resolve before any refund code is written:
Migration 0023 forces a refund row to be completed immediately, with no approval row. The design says the pharmacist requests a refund and the owner approves it. These can't both be true. Ask the user one question, with options: "Does the owner approve each refund before stock goes to quarantine, or does the pharmacist's confirmed refund take effect immediately and the owner reviews it afterward?" Record the answer in the design doc. If the answer needs a different constraint, write migration 0026. Don't edit 0023.

Build order, each as its own commit with tests:

Refund request: same day, whole sale only, not already voided or refunded, confirmed_at_counter true. Lock the sale and batch rows before writing. Write the refund row. Write one held stock_quarantine row per batch line. Increase physical quantity_on_hand with a reversal movement. Write an audit row.
Owner release: held to released, with decided_by and decided_at. No quantity change. Test that released units become sellable and that held units are skipped by allocation.
Owner expired sign-off: held to destroyed. Reduce quantity_on_hand with an adjustment movement that references the quarantine row. Test that destroyed units are never sellable.
Money-back for a refund: use the existing money-back screen against the refund row as the approved void. Test that a refund can't be combined with a void on the same sale.
Screens: a refund button in sales history detail (pharmacist, with the at-counter checkbox). Owner screens for quarantine release and expired sign-off.
Restore check with refund data: export, load into an empty pos_restore_test, compare counts and sums, drop the test database.

Nothing from this build gets pushed until the user reviews the diff.

5. Current gaps and their state
Sale allocation reads quantity_on_hand minus held quarantine (sellable.ts). This is already live in f3473a7. Test it when quarantine rows exist.
Five summary and value readers still count all units as on hand. Refunds need them updated to show sellable and held separately. Check each reader against docs/refunds-design.md section 3.
Supplier returns and expired write-offs are owner-approved stock-out movements. Not designed in detail. Write the design before code.
Void approval on past-day sales: approveVoid has no date check. Client decision still open. Ask the user.
Pending requests from 25 November are still open in pos_dev. Expiry is a client decision.
6. Staff invitations with Brevo

Decision: Brevo. It's suitable for this volume and this use. It has a transactional-email API and sender-domain verification, and it is a France-based provider. Before the client signs anything, check the current plan's daily sending limit and its data-processing terms. Don't rely on figures from memory.

Setup:

Verify a sender domain in Brevo, and set SPF, DKIM, and DMARC records.
Store the key as BREVO_API_KEY in Render's environment, and in .env.local (gitignored). Never commit it. Also set BREVO_SENDER_EMAIL and BREVO_SENDER_NAME.

Build (each step its own commit):

New table staff_invitations (migration 0026): hashed token, user id, organization id, branch id, expires at (72 hours), used at. The token is single-use.
A small Brevo client module. Tests use a fake sender, so no real email is sent during tests.
Owner-only action to invite a staff member: creates the user and assignment, stores the hashed token, and sends the email. The email contains a link only, never a password.
Accept page: the staff member sets a password through the link. Expired or used links show a clear message.
Password reset uses the same token mechanism.

Blocked until: the Ghana Data Protection review is done by a Ghanaian lawyer, before real staff or customer data is stored. Demo data is fine until then.

7. Manual test guide (for the user, in order)

Run these on localhost:3000 against pos_dev. Never run destructive tests on the live site.

A. Void (cashier to owner). Sign in as the cashier. Open sales history, pick a sale from today, request a void with a 10-character reason. Expect "Request sent." Check: select status from sale_voids order by requested_at desc limit 1; returns pending_approval. Sign in as the owner, approve it. Expect status completed and stock up by the sale quantity, once.

B. Reject. Same as A, but the owner clicks Reject. Expect no stock change, and a rejected decision row.

C. Money-back. Cash entry against a voided sale: matched. Cash entry with no void: flagged with "No approved void for this sale." MoMo entry with a wrong ID: flagged. A date other than today: rejected with "A money-back must be dated today."

D. Cash count. Open Cash count. Expected cash shows. Save a count. Reload: it shows read-only. Try saving a second count: it's refused.

E. Owner review. Open Flagged money-backs. A blank note is blocked. A note of 5 or more characters saves, and the entry leaves the list. The daily report still lists it, marked as acknowledged.

F. Refund (after the build). Sell a medicine. On the sale, request a refund with the at-counter box ticked. Expect the stock to show as held, not sellable. Try to sell that medicine: the held units must not be sold. Owner releases the units: they become sellable. Repeat with expired units: owner signs off as destroyed, and they never become sellable.

G. Restore. Run the export, restore into pos_restore_test, compare counts and sums, drop the test database.

8. Definition of done
Live void requests work on pos_demo, verified by a real request on localhost against the migrated database.
Refund path tested end to end on pos_dev, with held stock never sellable.
Restore check passes, including refund and quarantine rows.
Full test suite passes with the reported count. Typecheck and lint are clean.
Invitations sent through Brevo, with a working accept page. Gated on the lawyer's review.
Every commit reviewed, and origin/demo is green on Render.
9. Gotchas from this project
A migration edit after it ran caused a stale ledger once. Never do it.
A missing server-side export of a pushed commit broke the build. Check imports against HEAD.
Dropping a unique constraint also drops its index. Add a replacement in the same migration.
Foreign keys must come after the unique constraint they reference, in migration order.
Migrate reports nothing on success. Always check the ledger count.
The owner's view and cashier's view must never show unit cost.

If anything here conflicts with docs/refunds-design.md or the ADRs in docs/adr, stop and ask the user.