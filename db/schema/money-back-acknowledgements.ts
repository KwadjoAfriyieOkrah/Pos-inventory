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
import { saleMoneyBacks } from "./sale-money-backs";
import { users } from "./users";

export const moneyBackAcknowledgements = pgTable(
  "money_back_acknowledgements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    moneyBackId: uuid("money_back_id").notNull(),
    acknowledgedBy: uuid("acknowledged_by").notNull(),
    note: text("note").notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "money_back_acknowledgements_branch_organization_fk",
      columns: [table.branchId, table.organizationId],
      foreignColumns: [branches.id, branches.organizationId],
    }),
    foreignKey({
      name: "money_back_acknowledgements_money_back_branch_fk",
      columns: [table.moneyBackId, table.branchId],
      foreignColumns: [saleMoneyBacks.id, saleMoneyBacks.branchId],
    }),
    foreignKey({
      name: "money_back_acknowledgements_acknowledged_by_organization_fk",
      columns: [table.acknowledgedBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    check(
      "money_back_acknowledgements_note_check",
      sql`length(${table.note}) between 5 and 200`,
    ),
    uniqueIndex("money_back_acknowledgements_money_back_unique").on(
      table.moneyBackId,
    ),
  ],
);
