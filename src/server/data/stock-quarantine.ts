import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  auditEvents,
  batches,
  medicines,
  saleVoids,
  sales,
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

export type HeldQuarantineRow = {
  id: string;
  medicineName: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  refundSaleNumber: string;
  createdAt: string;
};

export async function listHeldQuarantine(
  scope: DataScope,
  access: AuthorizedBranch,
): Promise<HeldQuarantineRow[]> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleRefund,
  );

  const rows = await db
    .select({
      id: stockQuarantine.id,
      medicineName: medicines.name,
      batchNumber: batches.batchNumber,
      expiryDate: batches.expiryDate,
      quantity: stockQuarantine.quantity,
      refundSaleNumber: sales.saleNumber,
      createdAt: stockQuarantine.createdAt,
    })
    .from(stockQuarantine)
    .innerJoin(
      batches,
      and(
        eq(batches.id, stockQuarantine.batchId),
        eq(batches.organizationId, stockQuarantine.organizationId),
        eq(batches.branchId, stockQuarantine.branchId),
      ),
    )
    .innerJoin(
      medicines,
      and(
        eq(medicines.id, batches.medicineId),
        eq(medicines.organizationId, batches.organizationId),
      ),
    )
    .innerJoin(
      saleVoids,
      and(
        eq(saleVoids.id, stockQuarantine.refundId),
        eq(saleVoids.organizationId, stockQuarantine.organizationId),
        eq(saleVoids.branchId, stockQuarantine.branchId),
        eq(saleVoids.kind, "refund"),
      ),
    )
    .innerJoin(
      sales,
      and(
        eq(sales.id, saleVoids.saleId),
        eq(sales.organizationId, saleVoids.organizationId),
        eq(sales.branchId, saleVoids.branchId),
      ),
    )
    .where(
      and(
        eq(stockQuarantine.organizationId, access.organizationId),
        eq(stockQuarantine.branchId, access.branchId),
        eq(stockQuarantine.status, "held"),
      ),
    )
    .orderBy(asc(stockQuarantine.createdAt), asc(stockQuarantine.id));

  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}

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
