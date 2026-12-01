import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  auditEvents,
  refundAcknowledgements,
  saleVoids,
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

function isDuplicateRefundAcknowledgement(error: unknown): boolean {
  let current = error;
  const visited = new Set<object>();
  while (
    typeof current === "object" &&
    current !== null &&
    !visited.has(current)
  ) {
    visited.add(current);
    if (
      "code" in current &&
      current.code === "23505" &&
      "constraint" in current &&
      current.constraint === "refund_acknowledgements_refund_unique"
    ) {
      return true;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

export async function acknowledgeRefund(
  scope: DataScope,
  access: AuthorizedBranch,
  input: { refundId: string; note: string },
): Promise<{ id: string; acknowledgedAt: Date }> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleRefund,
  );
  const parsed = noteSchema.safeParse(input.note);
  if (!parsed.success) {
    throw new SaleValidationError(
      parsed.error.issues[0]?.message ??
        "The acknowledgement note is invalid.",
    );
  }

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

      const [refund] = await tx
        .select({ id: saleVoids.id, kind: saleVoids.kind })
        .from(saleVoids)
        .where(
          and(
            eq(saleVoids.id, input.refundId),
            eq(saleVoids.organizationId, access.organizationId),
            eq(saleVoids.branchId, access.branchId),
          ),
        )
        .limit(1)
        .for("update");
      if (!refund || refund.kind !== "refund") {
        throw new SaleValidationError(
          "Refund not found in this branch.",
        );
      }

      const [acknowledgement] = await tx
        .insert(refundAcknowledgements)
        .values({
          organizationId: access.organizationId,
          branchId: access.branchId,
          refundId: refund.id,
          acknowledgedBy: scope.userId,
          note: parsed.data,
        })
        .returning({
          id: refundAcknowledgements.id,
          acknowledgedAt: refundAcknowledgements.acknowledgedAt,
        });

      await tx.insert(auditEvents).values({
        organizationId: access.organizationId,
        branchId: access.branchId,
        actorUserId: scope.userId,
        action: "sale.refund_acknowledged",
        entityType: "sale_void",
        entityId: refund.id,
        payload: { acknowledgementId: acknowledgement.id },
      });

      return acknowledgement;
    });
  } catch (error) {
    if (isDuplicateRefundAcknowledgement(error)) {
      throw new SaleValidationError("This refund is already acknowledged.");
    }
    throw error;
  }
}
