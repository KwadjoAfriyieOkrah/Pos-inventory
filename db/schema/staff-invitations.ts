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
import { roles } from "./roles";
import { users } from "./users";

export const staffInvitations = pgTable(
  "staff_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    userId: uuid("user_id").notNull(),
    roleId: uuid("role_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      name: "staff_invitations_branch_organization_fk",
      columns: [table.branchId, table.organizationId],
      foreignColumns: [branches.id, branches.organizationId],
    }),
    foreignKey({
      name: "staff_invitations_user_organization_fk",
      columns: [table.userId, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    foreignKey({
      name: "staff_invitations_role_organization_fk",
      columns: [table.roleId, table.organizationId],
      foreignColumns: [roles.id, roles.organizationId],
    }),
    foreignKey({
      name: "staff_invitations_created_by_organization_fk",
      columns: [table.createdBy, table.organizationId],
      foreignColumns: [users.id, users.organizationId],
    }),
    check(
      "staff_invitations_token_hash_length_check",
      sql`length(${table.tokenHash}) = 64`,
    ),
    check(
      "staff_invitations_used_after_created_check",
      sql`${table.usedAt} is null or ${table.usedAt} > ${table.createdAt}`,
    ),
    uniqueIndex("staff_invitations_token_hash_unique").on(table.tokenHash),
  ],
);
