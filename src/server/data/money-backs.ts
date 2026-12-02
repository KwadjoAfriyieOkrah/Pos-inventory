import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  moneyBackAcknowledgements,
  payments,
  saleLines,
  saleMoneyBacks,
  saleVoids,
  sales,
} from "../../../db/schema";
import { accraToday } from "@/lib/time";
import { db } from "@/server/db/client";
import { requireCounterTerminal } from "@/server/auth/terminal";
import { PERMISSIONS } from "./permissions";
import { SaleValidationError } from "./sales";
import {
  requireBranch,
  type AuthorizedBranch,
  type DataScope,
} from "./scope";

type MoneyBackTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type MoneyBackResult = {
  status: "matched" | "flagged";
  id: string;
  message: string;
};

const dateSchema = z
  .union([z.date(), z.string().datetime()])
  .transform((value) => (typeof value === "string" ? new Date(value) : value));

const cashSchema = z.object({
  saleNumber: z.string().trim().min(1),
  occurredAt: dateSchema,
  amountPesewas: z.number().int().positive(),
});

const momoSchema = z.object({
  originalReference: z.string().trim().min(1).max(40),
  refundReference: z.string().trim().min(1).max(40),
  occurredAt: dateSchema,
  medicineId: z.string().uuid(),
  amountPesewas: z.number().int().positive(),
});

function firstIssue(error: z.ZodError): SaleValidationError {
  const issue = error.issues[0];
  return new SaleValidationError(
    issue?.message ?? "The money-back details are invalid.",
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

async function findApprovedVoid(
  tx: MoneyBackTransaction,
  access: AuthorizedBranch,
  saleId: string,
): Promise<string | null> {
  const [voidRow] = await tx
    .select({ id: saleVoids.id })
    .from(saleVoids)
    .where(
      and(
        eq(saleVoids.organizationId, access.organizationId),
        eq(saleVoids.branchId, access.branchId),
        eq(saleVoids.saleId, saleId),
        eq(saleVoids.status, "completed"),
      ),
    )
    .limit(1);
  return voidRow?.id ?? null;
}

async function insertFlagged(
  tx: MoneyBackTransaction,
  scope: DataScope,
  access: AuthorizedBranch,
  input: {
    method: "cash" | "momo";
    occurredAt: Date;
    amountPesewas: number;
    flagReason: string;
    originalReference?: string | null;
    refundReference?: string | null;
  },
): Promise<MoneyBackResult> {
  const [row] = await tx
    .insert(saleMoneyBacks)
    .values({
      organizationId: access.organizationId,
      branchId: access.branchId,
      method: input.method,
      amountPesewas: input.amountPesewas,
      occurredAt: input.occurredAt,
      recordedBy: scope.userId,
      matchStatus: "flagged",
      flagReason: input.flagReason,
      originalReference: input.originalReference ?? null,
      refundReference: input.refundReference ?? null,
      saleId: null,
      voidId: null,
      medicineId: null,
    })
    .returning({ id: saleMoneyBacks.id });
  return { status: "flagged", id: row.id, message: input.flagReason };
}

export async function recordCashMoneyBack(
  scope: DataScope,
  access: AuthorizedBranch,
  input: {
    saleNumber: string;
    occurredAt: Date | string;
    amountPesewas: number;
  },
): Promise<MoneyBackResult> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleCreate,
  );
  await requireCounterTerminal();
  const occurredAt = new Date(input.occurredAt);
  // A date mismatch is an entry error the pharmacist fixes now, not a suspicious match, so it is rejected rather than flagged.
  if (accraToday(occurredAt) !== accraToday()) {
    throw new SaleValidationError("A money-back must be dated today.");
  }
  const parsed = cashSchema.safeParse(input);
  if (!parsed.success) throw firstIssue(parsed.error);
  const value = parsed.data;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

      const [sale] = await tx
        .select({
          id: sales.id,
          totalPesewas: sales.totalPesewas,
        })
        .from(sales)
        .where(
          and(
            eq(sales.organizationId, access.organizationId),
            eq(sales.branchId, access.branchId),
            eq(sales.saleNumber, value.saleNumber),
          ),
        )
        .limit(1);
      if (!sale) {
        throw new SaleValidationError("Sale not found in this branch.");
      }

      const voidId = await findApprovedVoid(tx, access, sale.id);
      if (!voidId) {
        return insertFlagged(tx, scope, access, {
          method: "cash",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "No approved void for this sale.",
        });
      }
      if (value.amountPesewas !== sale.totalPesewas) {
        return insertFlagged(tx, scope, access, {
          method: "cash",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "Amount differs from the sale total.",
        });
      }

      const [line] = await tx
        .select({ medicineId: saleLines.medicineId })
        .from(saleLines)
        .where(eq(saleLines.saleId, sale.id))
        .limit(1);
      if (!line) {
        return insertFlagged(tx, scope, access, {
          method: "cash",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "Medicine is not on that sale.",
        });
      }

      const [row] = await tx
        .insert(saleMoneyBacks)
        .values({
          organizationId: access.organizationId,
          branchId: access.branchId,
          method: "cash",
          amountPesewas: value.amountPesewas,
          occurredAt: value.occurredAt,
          recordedBy: scope.userId,
          matchStatus: "matched",
          flagReason: null,
          saleId: sale.id,
          voidId,
          medicineId: line.medicineId,
          originalReference: null,
          refundReference: null,
        })
        .returning({ id: saleMoneyBacks.id });
      return {
        status: "matched" as const,
        id: row.id,
        message: "Cash money-back recorded.",
      };
    });
  } catch (error) {
    if (isDuplicateVoid(error)) {
      throw new SaleValidationError("This void already has a money-back.");
    }
    throw error;
  }
}

export async function recordMomoMoneyBack(
  scope: DataScope,
  access: AuthorizedBranch,
  input: {
    originalReference: string;
    refundReference: string;
    occurredAt: Date | string;
    medicineId: string;
    amountPesewas: number;
  },
): Promise<MoneyBackResult> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleCreate,
  );
  await requireCounterTerminal();
  const occurredAt = new Date(input.occurredAt);
  // A date mismatch is an entry error the pharmacist fixes now, not a suspicious match, so it is rejected rather than flagged.
  if (accraToday(occurredAt) !== accraToday()) {
    throw new SaleValidationError("A money-back must be dated today.");
  }
  const parsed = momoSchema.safeParse(input);
  if (!parsed.success) throw firstIssue(parsed.error);
  const value = parsed.data;

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

      const matches = await tx
        .select({
          id: sales.id,
          totalPesewas: sales.totalPesewas,
          createdAt: sales.createdAt,
        })
        .from(payments)
        .innerJoin(sales, eq(payments.saleId, sales.id))
        .where(
          and(
            eq(payments.method, "momo"),
            eq(payments.reference, value.originalReference),
            eq(sales.organizationId, access.organizationId),
            eq(sales.branchId, access.branchId),
          ),
        );

      if (matches.length === 0) {
        return insertFlagged(tx, scope, access, {
          method: "momo",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "No MoMo sale matches this ID.",
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        });
      }
      if (matches.length > 1) {
        return insertFlagged(tx, scope, access, {
          method: "momo",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "More than one sale uses this MoMo ID.",
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        });
      }

      const sale = matches[0];
      if (accraToday(sale.createdAt) !== accraToday(value.occurredAt)) {
        return insertFlagged(tx, scope, access, {
          method: "momo",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "Sale is from a different day.",
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        });
      }

      const [line] = await tx
        .select({ id: saleLines.id })
        .from(saleLines)
        .where(
          and(
            eq(saleLines.saleId, sale.id),
            eq(saleLines.medicineId, value.medicineId),
          ),
        )
        .limit(1);
      if (!line) {
        return insertFlagged(tx, scope, access, {
          method: "momo",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "Medicine is not on that sale.",
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        });
      }

      if (sale.totalPesewas !== value.amountPesewas) {
        return insertFlagged(tx, scope, access, {
          method: "momo",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "Amount differs from the sale total.",
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        });
      }

      const voidId = await findApprovedVoid(tx, access, sale.id);
      if (!voidId) {
        return insertFlagged(tx, scope, access, {
          method: "momo",
          occurredAt: value.occurredAt,
          amountPesewas: value.amountPesewas,
          flagReason: "No approved void for this sale.",
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        });
      }

      const [row] = await tx
        .insert(saleMoneyBacks)
        .values({
          organizationId: access.organizationId,
          branchId: access.branchId,
          method: "momo",
          amountPesewas: value.amountPesewas,
          occurredAt: value.occurredAt,
          recordedBy: scope.userId,
          matchStatus: "matched",
          flagReason: null,
          saleId: sale.id,
          voidId,
          medicineId: value.medicineId,
          originalReference: value.originalReference,
          refundReference: value.refundReference,
        })
        .returning({ id: saleMoneyBacks.id });
      return {
        status: "matched" as const,
        id: row.id,
        message: "MoMo money-back recorded.",
      };
    });
  } catch (error) {
    const { code, constraint } = postgresFields(error);
    if (code === "23505") {
      if (constraint === "sale_money_backs_momo_refund_unique") {
        throw new SaleValidationError("This MoMo refund ID is already recorded.");
      }
      if (constraint === "sale_money_backs_void_unique") {
        const [duplicateRefund] = await db
          .select({ id: saleMoneyBacks.id })
          .from(saleMoneyBacks)
          .where(
            and(
              eq(saleMoneyBacks.branchId, access.branchId),
              eq(saleMoneyBacks.refundReference, value.refundReference),
            ),
          )
          .limit(1);
        if (duplicateRefund) {
          throw new SaleValidationError("This MoMo refund ID is already recorded.");
        }
        throw new SaleValidationError("This void already has a money-back.");
      }
    }
    throw error;
  }
}

export async function getDailyMoneyBackReport(
  scope: DataScope,
  access: AuthorizedBranch,
  businessDate: string,
): Promise<{
  grossPesewas: number;
  cashMoneyBackPesewas: number;
  momoMoneyBackPesewas: number;
  netPesewas: number;
  flagged: {
    occurredAt: Date;
    method: string;
    amountPesewas: number;
    flagReason: string | null;
    originalReference: string | null;
    refundReference: string | null;
    acknowledgedAt: Date | null;
    acknowledgedNote: string | null;
  }[];
  flaggedCount: number;
}> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleCreate,
  );

  const saleRows = await db
    .select({
      totalPesewas: sales.totalPesewas,
      createdAt: sales.createdAt,
    })
    .from(sales)
    .where(
      and(
        eq(sales.organizationId, access.organizationId),
        eq(sales.branchId, access.branchId),
      ),
    );

  const moneyBackRows = await db
    .select({
      method: saleMoneyBacks.method,
      amountPesewas: saleMoneyBacks.amountPesewas,
      matchStatus: saleMoneyBacks.matchStatus,
      occurredAt: saleMoneyBacks.occurredAt,
      flagReason: saleMoneyBacks.flagReason,
      originalReference: saleMoneyBacks.originalReference,
      refundReference: saleMoneyBacks.refundReference,
      acknowledgedAt: moneyBackAcknowledgements.acknowledgedAt,
      acknowledgedNote: moneyBackAcknowledgements.note,
    })
    .from(saleMoneyBacks)
    .leftJoin(
      moneyBackAcknowledgements,
      eq(moneyBackAcknowledgements.moneyBackId, saleMoneyBacks.id),
    )
    .where(
      and(
        eq(saleMoneyBacks.organizationId, access.organizationId),
        eq(saleMoneyBacks.branchId, access.branchId),
      ),
    );

  const grossPesewas = saleRows
    .filter((row) => accraToday(row.createdAt) === businessDate)
    .reduce((sum, row) => sum + row.totalPesewas, 0);
  const forDay = moneyBackRows.filter(
    (row) => accraToday(row.occurredAt) === businessDate,
  );
  const cashMoneyBackPesewas = forDay
    .filter((row) => row.matchStatus === "matched" && row.method === "cash")
    .reduce((sum, row) => sum + row.amountPesewas, 0);
  const momoMoneyBackPesewas = forDay
    .filter((row) => row.matchStatus === "matched" && row.method === "momo")
    .reduce((sum, row) => sum + row.amountPesewas, 0);
  const flagged = forDay
    .filter((row) => row.matchStatus === "flagged")
    .map((row) => ({
      occurredAt: row.occurredAt,
      method: row.method,
      amountPesewas: row.amountPesewas,
      flagReason: row.flagReason,
      originalReference: row.originalReference,
      refundReference: row.refundReference,
      acknowledgedAt: row.acknowledgedAt,
      acknowledgedNote: row.acknowledgedNote,
    }));

  return {
    grossPesewas,
    cashMoneyBackPesewas,
    momoMoneyBackPesewas,
    netPesewas: grossPesewas - cashMoneyBackPesewas - momoMoneyBackPesewas,
    flagged,
    flaggedCount: flagged.length,
  };
}

function isDuplicateVoid(error: unknown): boolean {
  const { code, constraint } = postgresFields(error);
  return code === "23505" && constraint === "sale_money_backs_void_unique";
}
