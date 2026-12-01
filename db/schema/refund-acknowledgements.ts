import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { saleVoids } from "./sale-voids";
import { users } from "./users";

export const refundAcknowledgements = pgTable(
  "refund_acknowledgements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    refundId: uuid("refund_id").notNull(),
    acknowledgedBy: uuid("acknowledged_by").notNull(),
    note: text("note").notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "refund_acknowledgements_branch_organization_fk",
      columns: [table.branchId, table.organizationId],
      foreignColumns: [branches.id, branches.organizationId],
    }),
    foreignKey({
      name: "refund_acknowledgements_refund_branch_fk",
      columns: [table.refundId, table.branchId],
      foreignColumns: [saleVoids.id, saleVoids.branchId],
    }),
    foreignKey({
      name: "refund_acknowledgements_acknowledged_by_organization_fk",
      columns: [table.acknowledgedBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    check(
      "refund_acknowledgements_note_check",
      sql`length(${table.note}) between 5 and 200`,
    ),
    uniqueIndex("refund_acknowledgements_refund_unique").on(table.refundId),
  ],
);
