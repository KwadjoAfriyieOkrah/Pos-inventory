import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { users } from "./users";

export const dailyCashCounts = pgTable(
  "daily_cash_counts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    businessDate: date("business_date").notNull(),
    countedPesewas: bigint("counted_pesewas", { mode: "number" }).notNull(),
    expectedPesewas: bigint("expected_pesewas", { mode: "number" }).notNull(),
    differencePesewas: bigint("difference_pesewas", { mode: "number" }).notNull(),
    countedBy: uuid("counted_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "daily_cash_counts_branch_organization_fk",
      columns: [table.branchId, table.organizationId],
      foreignColumns: [branches.id, branches.organizationId],
    }),
    foreignKey({
      name: "daily_cash_counts_counted_by_organization_fk",
      columns: [table.countedBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    check(
      "daily_cash_counts_counted_check",
      sql`${table.countedPesewas} >= 0`,
    ),
    uniqueIndex("daily_cash_counts_branch_date_unique").on(
      table.branchId,
      table.businessDate,
    ),
  ],
);
