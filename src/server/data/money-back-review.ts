import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  auditEvents,
  moneyBackAcknowledgements,
  saleMoneyBacks,
} from "../../../db/schema";
import { db } from "@/server/db/client";
import { PERMISSIONS } from "./permissions";
import { SaleValidationError } from "./sales";
import {
  requireBranch,
  type AuthorizedBranch,
  type DataScope,
} from "./scope";

const noteSchema = z.string().trim().min(5).max(200);

function firstIssue(error: z.ZodError): SaleValidationError {
  const issue = error.issues[0];
  return new SaleValidationError(
    issue?.message ?? "The acknowledgement note is invalid.",
  );
}

function postgresFields(error: unknown): { code?: string; constraint?: string } {
  let current = error;
  const visited = new Set<object>();
  while (
    typeof current === "object" &&
    current !== null &&
    !visited.has(current)
  ) {
    visited.add(current);
    const code =
      "code" in current && typeof current.code === "string"
        ? current.code
        : undefined;
    const constraint =
      "constraint" in current && typeof current.constraint === "string"
        ? current.constraint
        : undefined;
    if (code || constraint) return { code, constraint };
    current = "cause" in current ? current.cause : undefined;
  }
  return {};
}

export async function acknowledgeFlaggedMoneyBack(
  scope: DataScope,
  access: AuthorizedBranch,
  input: { moneyBackId: string; note: string },
): Promise<{ id: string; acknowledgedAt: Date }> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleRefund,
  );
  const parsed = noteSchema.safeParse(input.note);
  if (!parsed.success) throw firstIssue(parsed.error);
  const note = parsed.data;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

      const [entry] = await tx
        .select({
          id: saleMoneyBacks.id,
          matchStatus: saleMoneyBacks.matchStatus,
        })
        .from(saleMoneyBacks)
        .where(
          and(
            eq(saleMoneyBacks.organizationId, access.organizationId),
            eq(saleMoneyBacks.branchId, access.branchId),
            eq(saleMoneyBacks.id, input.moneyBackId),
          ),
        )
        .limit(1);
      if (!entry) {
        throw new SaleValidationError(
          "Money-back entry not found in this branch.",
        );
      }
      if (entry.matchStatus !== "flagged") {
        throw new SaleValidationError("Only flagged entries need acknowledgement.");
      }

      const [acknowledgement] = await tx
        .insert(moneyBackAcknowledgements)
        .values({
          organizationId: access.organizationId,
          branchId: access.branchId,
          moneyBackId: entry.id,
          acknowledgedBy: scope.userId,
          note,
        })
        .returning({
          id: moneyBackAcknowledgements.id,
          acknowledgedAt: moneyBackAcknowledgements.acknowledgedAt,
        });

      await tx.insert(auditEvents).values({
        organizationId: access.organizationId,
        branchId: access.branchId,
        actorUserId: scope.userId,
        action: "money_back.acknowledged",
        entityType: "money_back",
        entityId: entry.id,
        payload: {},
      });

      return acknowledgement;
    });
  } catch (error) {
    const { code, constraint } = postgresFields(error);
    if (
      code === "23505" &&
      constraint === "money_back_acknowledgements_money_back_unique"
    ) {
      throw new SaleValidationError("This entry is already acknowledged.");
    }
    throw error;
  }
}

export async function listUnacknowledgedFlaggedMoneyBacks(
  scope: DataScope,
  access: AuthorizedBranch,
): Promise<
  {
    id: string;
    occurredAt: string;
    method: string;
    amountPesewas: number;
    flagReason: string | null;
    originalReference: string | null;
    refundReference: string | null;
  }[]
> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleRefund,
  );

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

    const rows = await tx
      .select({
        id: saleMoneyBacks.id,
        occurredAt: saleMoneyBacks.occurredAt,
        method: saleMoneyBacks.method,
        amountPesewas: saleMoneyBacks.amountPesewas,
        flagReason: saleMoneyBacks.flagReason,
        originalReference: saleMoneyBacks.originalReference,
        refundReference: saleMoneyBacks.refundReference,
      })
      .from(saleMoneyBacks)
      .leftJoin(
        moneyBackAcknowledgements,
        and(
          eq(moneyBackAcknowledgements.moneyBackId, saleMoneyBacks.id),
          eq(
            moneyBackAcknowledgements.organizationId,
            access.organizationId,
          ),
          eq(moneyBackAcknowledgements.branchId, access.branchId),
        ),
      )
      .where(
        and(
          eq(saleMoneyBacks.organizationId, access.organizationId),
          eq(saleMoneyBacks.branchId, access.branchId),
          eq(saleMoneyBacks.matchStatus, "flagged"),
          isNull(moneyBackAcknowledgements.id),
        ),
      )
      .orderBy(asc(saleMoneyBacks.occurredAt), asc(saleMoneyBacks.id));

    return rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      method: row.method,
      amountPesewas: row.amountPesewas,
      flagReason: row.flagReason,
      originalReference: row.originalReference,
      refundReference: row.refundReference,
    }));
  });
}
