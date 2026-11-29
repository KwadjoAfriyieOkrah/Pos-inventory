import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { branches } from "./branches";
import { medicines } from "./medicines";
import { saleVoids } from "./sale-voids";
import { sales } from "./sales";
import { users } from "./users";

export const saleMoneyBacks = pgTable(
  "sale_money_backs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    method: text("method").notNull(),
    amountPesewas: bigint("amount_pesewas", { mode: "number" }).notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    matchStatus: text("match_status").notNull(),
    flagReason: text("flag_reason"),
    saleId: uuid("sale_id"),
    voidId: uuid("void_id"),
    medicineId: uuid("medicine_id"),
    originalReference: text("original_reference"),
    refundReference: text("refund_reference"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "sale_money_backs_branch_organization_fk",
      columns: [table.branchId, table.organizationId],
      foreignColumns: [branches.id, branches.organizationId],
    }),
    foreignKey({
      name: "sale_money_backs_recorded_by_organization_fk",
      columns: [table.recordedBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    foreignKey({
      name: "sale_money_backs_sale_branch_fk",
      columns: [table.saleId, table.branchId],
      foreignColumns: [sales.id, sales.branchId],
    }),
    foreignKey({
      name: "sale_money_backs_void_branch_fk",
      columns: [table.voidId, table.branchId],
      foreignColumns: [saleVoids.id, saleVoids.branchId],
    }),
    foreignKey({
      name: "sale_money_backs_medicine_organization_fk",
      columns: [table.medicineId, table.organizationId],
      foreignColumns: [medicines.id, medicines.organizationId],
    }),
    unique("sale_money_backs_id_branch_id_unique").on(table.id, table.branchId),
    check(
      "sale_money_backs_method_check",
      sql`${table.method} in ('cash', 'momo')`,
    ),
    check(
      "sale_money_backs_match_status_check",
      sql`${table.matchStatus} in ('matched', 'flagged')`,
    ),
    check(
      "sale_money_backs_amount_check",
      sql`${table.amountPesewas} > 0`,
    ),
    check(
      "sale_money_backs_cash_references_check",
      sql`${table.method} <> 'cash' or (${table.originalReference} is null and ${table.refundReference} is null)`,
    ),
    check(
      "sale_money_backs_momo_references_check",
      sql`${table.method} <> 'momo' or (${table.originalReference} is not null and ${table.refundReference} is not null)`,
    ),
    check(
      "sale_money_backs_matched_check",
      sql`${table.matchStatus} <> 'matched' or (${table.saleId} is not null and ${table.voidId} is not null and ${table.medicineId} is not null and ${table.flagReason} is null)`,
    ),
    check(
      "sale_money_backs_flagged_check",
      sql`${table.matchStatus} <> 'flagged' or (${table.saleId} is null and ${table.voidId} is null and ${table.medicineId} is null and ${table.flagReason} is not null and length(${table.flagReason}) between 5 and 200)`,
    ),
    uniqueIndex("sale_money_backs_void_unique")
      .on(table.voidId)
      .where(sql`${table.voidId} is not null`),
    uniqueIndex("sale_money_backs_momo_refund_unique")
      .on(table.branchId, table.refundReference)
      .where(sql`${table.refundReference} is not null`),
  ],
);
