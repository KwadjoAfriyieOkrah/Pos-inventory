import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { batches } from "./batches";
import { branches } from "./branches";
import { saleVoids } from "./sale-voids";
import { users } from "./users";

export const stockQuarantine = pgTable(
  "stock_quarantine",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull(),
    refundId: uuid("refund_id").notNull(),
    quantity: integer("quantity").notNull(),
    status: text("status").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "stock_quarantine_branch_organization_fk",
      columns: [table.branchId, table.organizationId],
      foreignColumns: [branches.id, branches.organizationId],
    }),
    foreignKey({
      name: "stock_quarantine_batch_branch_fk",
      columns: [table.batchId, table.branchId],
      foreignColumns: [batches.id, batches.branchId],
    }),
    foreignKey({
      name: "stock_quarantine_refund_branch_fk",
      columns: [table.refundId, table.branchId],
      foreignColumns: [saleVoids.id, saleVoids.branchId],
    }),
    foreignKey({
      name: "stock_quarantine_created_by_organization_fk",
      columns: [table.createdBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    foreignKey({
      name: "stock_quarantine_decided_by_organization_fk",
      columns: [table.decidedBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    check(
      "stock_quarantine_quantity_check",
      sql`${table.quantity} > 0`,
    ),
    check(
      "stock_quarantine_status_check",
      sql`${table.status} in ('held', 'released', 'destroyed')`,
    ),
    check(
      "stock_quarantine_reason_length_check",
      sql`length(${table.reason}) between 5 and 200`,
    ),
    check(
      "stock_quarantine_decision_check",
      sql`(${table.status} = 'held' and ${table.decidedBy} is null and ${table.decidedAt} is null) or (${table.status} <> 'held' and ${table.decidedBy} is not null and ${table.decidedAt} is not null)`,
    ),
    index("stock_quarantine_batch_status_idx").on(table.batchId, table.status),
  ],
);
