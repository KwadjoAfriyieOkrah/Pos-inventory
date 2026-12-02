import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  dailyCashCounts,
  saleMoneyBacks,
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

type DailyCashTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const countSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  countedPesewas: z.number().int().nonnegative(),
});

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

async function cashTotalsForDate(
  tx: DailyCashTransaction,
  branch: AuthorizedBranch,
  businessDate: string,
): Promise<{
  cashSalesPesewas: number;
  cashMoneyBackPesewas: number;
  expectedPesewas: number;
}> {
  const saleRows = await tx
    .select({
      totalPesewas: sales.totalPesewas,
      createdAt: sales.createdAt,
    })
    .from(sales)
    .where(
      and(
        eq(sales.organizationId, branch.organizationId),
        eq(sales.branchId, branch.branchId),
        eq(sales.paymentMethod, "cash"),
      ),
    );

  const moneyBackRows = await tx
    .select({
      amountPesewas: saleMoneyBacks.amountPesewas,
      occurredAt: saleMoneyBacks.occurredAt,
    })
    .from(saleMoneyBacks)
    .where(
      and(
        eq(saleMoneyBacks.organizationId, branch.organizationId),
        eq(saleMoneyBacks.branchId, branch.branchId),
        eq(saleMoneyBacks.method, "cash"),
        eq(saleMoneyBacks.matchStatus, "matched"),
      ),
    );

  const cashSalesPesewas = saleRows
    .filter((row) => accraToday(row.createdAt) === businessDate)
    .reduce((sum, row) => sum + row.totalPesewas, 0);
  const cashMoneyBackPesewas = moneyBackRows
    .filter((row) => accraToday(row.occurredAt) === businessDate)
    .reduce((sum, row) => sum + row.amountPesewas, 0);

  return {
    cashSalesPesewas,
    cashMoneyBackPesewas,
    expectedPesewas: cashSalesPesewas - cashMoneyBackPesewas,
  };
}

async function expectedCashPesewas(
  tx: DailyCashTransaction,
  branch: AuthorizedBranch,
  businessDate: string,
): Promise<number> {
  const totals = await cashTotalsForDate(tx, branch, businessDate);
  return totals.expectedPesewas;
}

export async function recordDailyCashCount(
  scope: DataScope,
  access: AuthorizedBranch,
  input: { businessDate: string; countedPesewas: number },
): Promise<{
  id: string;
  businessDate: string;
  countedPesewas: number;
  expectedPesewas: number;
  differencePesewas: number;
}> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.saleCreate,
  );
  await requireCounterTerminal();
  const parsed = countSchema.safeParse(input);
  if (!parsed.success) {
    throw new SaleValidationError("The cash count is invalid.");
  }
  const value = parsed.data;
  if (value.businessDate !== accraToday()) {
    throw new SaleValidationError("A cash count can only be recorded for today.");
  }

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

      const [existing] = await tx
        .select({ id: dailyCashCounts.id })
        .from(dailyCashCounts)
        .where(
          and(
            eq(dailyCashCounts.organizationId, access.organizationId),
            eq(dailyCashCounts.branchId, access.branchId),
            eq(dailyCashCounts.businessDate, value.businessDate),
          ),
        )
        .limit(1);
      if (existing) {
        throw new SaleValidationError(
          "A cash count is already recorded for this day.",
        );
      }

      const expectedPesewas = await expectedCashPesewas(
        tx,
        access,
        value.businessDate,
      );
      const differencePesewas = value.countedPesewas - expectedPesewas;
      const [row] = await tx
        .insert(dailyCashCounts)
        .values({
          organizationId: access.organizationId,
          branchId: access.branchId,
          businessDate: value.businessDate,
          countedPesewas: value.countedPesewas,
          expectedPesewas,
          differencePesewas,
          countedBy: scope.userId,
        })
        .returning({
          id: dailyCashCounts.id,
          businessDate: dailyCashCounts.businessDate,
          countedPesewas: dailyCashCounts.countedPesewas,
          expectedPesewas: dailyCashCounts.expectedPesewas,
          differencePesewas: dailyCashCounts.differencePesewas,
        });
      return row;
    });
  } catch (error) {
    const { code, constraint } = postgresFields(error);
    if (
      code === "23505" &&
      constraint === "daily_cash_counts_branch_date_unique"
    ) {
      throw new SaleValidationError(
        "A cash count is already recorded for this day.",
      );
    }
    throw error;
  }
}

export async function getDailyCashReport(
  scope: DataScope,
  access: AuthorizedBranch,
  businessDate: string,
): Promise<{
  cashSalesPesewas: number;
  cashMoneyBackPesewas: number;
  expectedPesewas: number;
  countedPesewas: number | null;
  differencePesewas: number | null;
  flaggedCashEntries: {
    occurredAt: Date;
    amountPesewas: number;
    flagReason: string | null;
    saleNumber: null;
  }[];
  flaggedCashTotalPesewas: number;
}> {
  access = await requireBranch(
    scope,
    access.branchId,
    PERMISSIONS.reportViewBranch,
  );

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);

    const totals = await cashTotalsForDate(tx, access, businessDate);
    const [countRow] = await tx
      .select({
        countedPesewas: dailyCashCounts.countedPesewas,
        differencePesewas: dailyCashCounts.differencePesewas,
      })
      .from(dailyCashCounts)
      .where(
        and(
          eq(dailyCashCounts.organizationId, access.organizationId),
          eq(dailyCashCounts.branchId, access.branchId),
          eq(dailyCashCounts.businessDate, businessDate),
        ),
      )
      .limit(1);

    const flaggedRows = await tx
      .select({
        occurredAt: saleMoneyBacks.occurredAt,
        amountPesewas: saleMoneyBacks.amountPesewas,
        flagReason: saleMoneyBacks.flagReason,
      })
      .from(saleMoneyBacks)
      .where(
        and(
          eq(saleMoneyBacks.organizationId, access.organizationId),
          eq(saleMoneyBacks.branchId, access.branchId),
          eq(saleMoneyBacks.method, "cash"),
          eq(saleMoneyBacks.matchStatus, "flagged"),
        ),
      );

    const flaggedCashEntries = flaggedRows
      .filter((row) => accraToday(row.occurredAt) === businessDate)
      .map((row) => ({
        occurredAt: row.occurredAt,
        amountPesewas: row.amountPesewas,
        flagReason: row.flagReason,
        saleNumber: null,
      }));

    return {
      cashSalesPesewas: totals.cashSalesPesewas,
      cashMoneyBackPesewas: totals.cashMoneyBackPesewas,
      expectedPesewas: totals.expectedPesewas,
      countedPesewas: countRow?.countedPesewas ?? null,
      differencePesewas: countRow?.differencePesewas ?? null,
      flaggedCashEntries,
      flaggedCashTotalPesewas: flaggedCashEntries.reduce(
        (sum, row) => sum + row.amountPesewas,
        0,
      ),
    };
  });
}
