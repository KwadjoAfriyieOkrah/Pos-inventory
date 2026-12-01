import "server-only";
import { and, eq, sql } from "drizzle-orm";
import {
  auditEvents,
  batches,
  stockMovements,
  stockQuarantine,
} from "../../../db/schema";
import { accraToday } from "@/lib/time";
import { db } from "@/server/db/client";
import { PERMISSIONS } from "./permissions";
import {
  requireBranch,
  type AuthorizedBranch,
  type DataScope,
} from "./scope";

type QuarantineTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type QuarantineResult =
  | { ok: true; quarantineId: string; status: "released" | "destroyed" }
  | { ok: false; message: string };

async function lockHeldQuarantine(
  tx: QuarantineTransaction,
  access: AuthorizedBranch,
  quarantineId: string,
): Promise<{ id: string; batchId: string; quantity: number } | null> {
  const [row] = await tx
    .select({
      id: stockQuarantine.id,
      batchId: stockQuarantine.batchId,
      quantity: stockQuarantine.quantity,
      status: stockQuarantine.status,
    })
    .from(stockQuarantine)
    .where(
      and(
        eq(stockQuarantine.id, quarantineId),
        eq(stockQuarantine.organizationId, access.organizationId),
        eq(stockQuarantine.branchId, access.branchId),
      ),
    )
    .limit(1)
    .for("update");

  if (!row) return null;
  if (row.status !== "held") return null;
  return { id: row.id, batchId: row.batchId, quantity: row.quantity };
}

export async function releaseQuarantine(
  scope: DataScope,
  access: AuthorizedBranch,
  quarantineId: string,
): Promise<QuarantineResult> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleRefund,
  );

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

    const row = await lockHeldQuarantine(tx, access, quarantineId);
    if (!row) {
      return { ok: false, message: "This quarantine row is not held." };
    }

    const [updated] = await tx
      .update(stockQuarantine)
      .set({
        status: "released",
        decidedBy: scope.userId,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(stockQuarantine.id, row.id),
          eq(stockQuarantine.organizationId, access.organizationId),
          eq(stockQuarantine.branchId, access.branchId),
          eq(stockQuarantine.status, "held"),
        ),
      )
      .returning({ id: stockQuarantine.id });

    if (!updated) {
      return { ok: false, message: "This quarantine row is not held." };
    }

    await tx.insert(auditEvents).values({
      organizationId: access.organizationId,
      branchId: access.branchId,
      actorUserId: scope.userId,
      action: "stock_quarantine.released",
      entityType: "stock_quarantine",
      entityId: row.id,
      payload: { status: "released" },
    });

    return { ok: true, quarantineId: row.id, status: "released" as const };
  });
}

export async function destroyQuarantine(
  scope: DataScope,
  access: AuthorizedBranch,
  quarantineId: string,
): Promise<QuarantineResult> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleRefund,
  );

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

    const row = await lockHeldQuarantine(tx, access, quarantineId);
    if (!row) {
      return { ok: false, message: "This quarantine row is not held." };
    }

    const [batch] = await tx
      .select({
        quantityOnHand: batches.quantityOnHand,
        expiryDate: batches.expiryDate,
      })
      .from(batches)
      .where(
        and(
          eq(batches.id, row.batchId),
          eq(batches.organizationId, access.organizationId),
          eq(batches.branchId, access.branchId),
        ),
      )
      .limit(1)
      .for("update");

    if (!batch) {
      return { ok: false, message: "Batch not found." };
    }
    if (batch.expiryDate >= accraToday()) {
      return {
        ok: false,
        message: "Only expired units can be destroyed.",
      };
    }
    if (batch.quantityOnHand < row.quantity) {
      return { ok: false, message: "Not enough stock to destroy." };
    }

    const [updated] = await tx
      .update(stockQuarantine)
      .set({
        status: "destroyed",
        decidedBy: scope.userId,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(stockQuarantine.id, row.id),
          eq(stockQuarantine.organizationId, access.organizationId),
          eq(stockQuarantine.branchId, access.branchId),
          eq(stockQuarantine.status, "held"),
        ),
      )
      .returning({ id: stockQuarantine.id });

    if (!updated) {
      return { ok: false, message: "This quarantine row is not held." };
    }

    await tx
      .update(batches)
      .set({ quantityOnHand: batch.quantityOnHand - row.quantity })
      .where(
        and(
          eq(batches.id, row.batchId),
          eq(batches.organizationId, access.organizationId),
          eq(batches.branchId, access.branchId),
        ),
      );

    await tx.insert(stockMovements).values({
      organizationId: access.organizationId,
      branchId: access.branchId,
      batchId: row.batchId,
      movementType: "adjustment",
      quantityDelta: -row.quantity,
      referenceId: row.id,
      createdBy: scope.userId,
    });

    await tx.insert(auditEvents).values({
      organizationId: access.organizationId,
      branchId: access.branchId,
      actorUserId: scope.userId,
      action: "stock_quarantine.destroyed",
      entityType: "stock_quarantine",
      entityId: row.id,
      payload: { status: "destroyed" },
    });

    return { ok: true, quarantineId: row.id, status: "destroyed" as const };
  });
}
