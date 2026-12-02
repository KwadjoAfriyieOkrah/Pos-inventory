import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { config as loadDotenv } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  auditEvents,
  batches,
  branches,
  medicines,
  organizations,
  payments,
  refundAcknowledgements,
  rolePermissions,
  roles,
  saleLines,
  saleVoids,
  sales,
  stockMovements,
  stockQuarantine,
  userBranchAssignments,
  users,
} from "../../db/schema";
import { accraToday } from "../../src/lib/time";
import { branchCodeFromName } from "../../src/lib/sale-number";
import { PERMISSIONS } from "../../src/server/data/permissions";
import { sellableQuantitySql } from "../../src/server/data/sellable";
import { exportRecords } from "../../scripts/export-records";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({
  path: join(process.cwd(), "tests", ".env.test"),
  quiet: true,
});
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for refund integration tests");
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const databaseName = new URL(process.env.DATABASE_URL).pathname.replace(/^\/+/, "");
if (databaseName !== "pos_test") {
  throw new Error("Refusing to run: DATABASE_URL must point to pos_test.");
}

type DbClient = typeof import("../../src/server/db/client")["db"];
type DataScope = import("../../src/server/data/scope").DataScope;
type AuthorizedBranch = import("../../src/server/data/scope").AuthorizedBranch;
type LoadScope = typeof import("../../src/server/auth/scope")["loadScope"];
type RequireBranch = typeof import("../../src/server/data/scope")["requireBranch"];
type RequestRefund = typeof import("../../src/server/data/sale-void")["requestRefund"];
type RequestVoid = typeof import("../../src/server/data/sale-void")["requestVoid"];
type AcknowledgeRefund =
  typeof import("../../src/server/data/refund-review")["acknowledgeRefund"];
type ListRefundsForReview =
  typeof import("../../src/server/data/refund-review")["listRefundsForReview"];
type ReleaseQuarantine =
  typeof import("../../src/server/data/stock-quarantine")["releaseQuarantine"];
type DestroyQuarantine =
  typeof import("../../src/server/data/stock-quarantine")["destroyQuarantine"];
type CompleteSale = typeof import("../../src/server/data/sales")["completeSale"];
type RefundResult = import("../../src/server/data/sale-void").RefundResult;
type QuarantineResult =
  import("../../src/server/data/stock-quarantine").QuarantineResult;
type ForbiddenErrorClass = typeof import("../../src/server/data/errors")["ForbiddenError"];

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", async () => {
  const real = await import("../../src/lib/env");
  return { env: real.env };
});
vi.mock("@/lib/time", async () => await import("../../src/lib/time"));
vi.mock("@/lib/money", async () => await import("../../src/lib/money"));
vi.mock("@/lib/sale-number", async () => await import("../../src/lib/sale-number"));
vi.mock("@/server/db/client", async () => await import("../../src/server/db/client"));
vi.mock("@/server/auth/terminal", async () => {
  const actual = await import("../../src/server/auth/terminal");
  return {
    ...actual,
    requireCounterTerminal: async () => ({
      id: "test-terminal",
      organizationId: "test-organization",
      branchId: "test-branch",
    }),
  };
});

let db: DbClient;
let pool: typeof import("../../src/server/db/client")["pool"];
let loadScope: LoadScope;
let requireBranch: RequireBranch;
let requestRefund: RequestRefund;
let requestVoid: RequestVoid;
let acknowledgeRefund: AcknowledgeRefund;
let listRefundsForReview: ListRefundsForReview;
let releaseQuarantine: ReleaseQuarantine;
let destroyQuarantine: DestroyQuarantine;
let completeSale: CompleteSale;
let ForbiddenError: ForbiddenErrorClass;

let branchCodeSequence = 0;

const REASON = "handed over at counter";

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ requireBranch } = await import("../../src/server/data/scope"));
  ({ requestRefund, requestVoid } = await import("../../src/server/data/sale-void"));
  ({ acknowledgeRefund, listRefundsForReview } = await import(
    "../../src/server/data/refund-review"
  ));
  ({ releaseQuarantine, destroyQuarantine } = await import(
    "../../src/server/data/stock-quarantine"
  ));
  ({ completeSale } = await import("../../src/server/data/sales"));
  ({ ForbiddenError } = await import("../../src/server/data/errors"));
});

afterAll(async () => {
  if (pool) await pool.end();
});

function shiftedDateString(days: number): string {
  const shifted = new Date(`${accraToday()}T12:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function shiftedDate(days: number): Date {
  return new Date(`${shiftedDateString(days)}T12:00:00.000Z`);
}

async function captureError(run: () => unknown | Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

function expectSuccess(result: RefundResult): string {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  return result.refundId;
}

function expectQuarantineSuccess(result: QuarantineResult): string {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  return result.quarantineId;
}

function expectFailure(result: { ok: boolean; message?: string }, message: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected a failed result");
  expect(result.message).toBe(message);
}

interface Context {
  organizationId: string;
  branchId: string;
  userId: string;
  scope: DataScope;
  access: AuthorizedBranch;
}

async function createContext(
  options: {
    organizationId?: string;
    branchId?: string;
    permissions?: readonly (typeof PERMISSIONS)[keyof typeof PERMISSIONS][];
  } = {},
): Promise<Context> {
  const organizationId = options.organizationId ?? randomUUID();
  if (!options.organizationId) {
    await db.insert(organizations).values({
      id: organizationId,
      name: `refund-org-${randomUUID()}`,
    });
  }

  const branchId = options.branchId ?? randomUUID();
  if (!options.branchId) {
    const suffix = String.fromCharCode(65 + (branchCodeSequence++ % 26));
    const branchName = `refund-branch-${randomUUID()}-${suffix}`;
    await db.insert(branches).values({
      id: branchId,
      organizationId,
      name: branchName,
      branchCode: branchCodeFromName(branchName),
      digitalAddress: `refund-addr-${randomUUID()}`,
      licenceNumber: randomUUID(),
      licenceExpiresOn: shiftedDateString(365),
    });
  }

  const roleId = randomUUID();
  await db.insert(roles).values({
    id: roleId,
    organizationId,
    code: `refund-role-${randomUUID()}`,
    name: "Refund role",
  });
  const permissions = options.permissions ?? [
    PERMISSIONS.saleCreate,
    PERMISSIONS.saleRefund,
    PERMISSIONS.saleVoid,
  ];
  for (const permission of permissions) {
    await db.insert(rolePermissions).values({ roleId, permission });
  }

  const userId = randomUUID();
  await db.insert(users).values({
    id: userId,
    organizationId,
    email: `refund-user-${randomUUID()}@example.com`,
    fullName: "Refund user",
  });
  await db.insert(userBranchAssignments).values({
    organizationId,
    userId,
    branchId,
    roleId,
  });

  const scope = await loadScope(userId, organizationId);
  const access = await requireBranch(scope, branchId, PERMISSIONS.saleCreate);
  return { organizationId, branchId, userId, scope, access };
}

interface BatchFixture {
  batchId: string;
  medicineId: string;
  medicineName: string;
}

async function createBatch(
  context: Context,
  quantityOnHand: number,
  expiryDate: string = shiftedDateString(60),
): Promise<BatchFixture> {
  const medicineId = randomUUID();
  const medicineName = `refund-medicine-${randomUUID()}`;
  await db.insert(medicines).values({
    id: medicineId,
    organizationId: context.organizationId,
    name: medicineName,
    dosageForm: "tablet",
    status: "active",
    classification: "OTC",
    unitPricePesewas: 1000,
  });

  const batchId = randomUUID();
  await db.insert(batches).values({
    id: batchId,
    organizationId: context.organizationId,
    branchId: context.branchId,
    medicineId,
    batchNumber: `refund-batch-${randomUUID()}`,
    expiryDate,
    unitCostPesewas: 500,
    quantityOnHand,
  });

  return { batchId, medicineId, medicineName };
}

interface SaleFixture {
  saleId: string;
  saleNumber: string;
  batchId: string;
  medicineId: string;
  totalPesewas: number;
  quantity: number;
}

async function createSaleFixture(
  context: Context,
  batch: BatchFixture,
  quantity: number,
  createdAt: Date = new Date(),
): Promise<SaleFixture> {
  const saleId = randomUUID();
  const saleNumber = `RF-${randomUUID()}`;
  const totalPesewas = quantity * 1000;
  await db.insert(sales).values({
    id: saleId,
    organizationId: context.organizationId,
    branchId: context.branchId,
    cashierId: context.userId,
    idempotencyKey: `refund-idem-${randomUUID()}`,
    saleNumber,
    totalPesewas,
    paymentMethod: "cash",
    createdAt,
  });

  await db.insert(saleLines).values({
    id: randomUUID(),
    saleId,
    medicineId: batch.medicineId,
    batchId: batch.batchId,
    quantity,
    unitPricePesewas: 1000,
    lineTotalPesewas: totalPesewas,
  });

  await db.insert(payments).values({
    id: randomUUID(),
    saleId,
    amountPesewas: totalPesewas,
    method: "cash",
    reference: null,
  });

  await db.insert(stockMovements).values({
    id: randomUUID(),
    organizationId: context.organizationId,
    branchId: context.branchId,
    batchId: batch.batchId,
    movementType: "sale",
    quantityDelta: -quantity,
    referenceId: saleId,
    createdBy: context.userId,
  });

  return {
    saleId,
    saleNumber,
    batchId: batch.batchId,
    medicineId: batch.medicineId,
    totalPesewas,
    quantity,
  };
}

async function batchQuantity(batchId: string): Promise<number> {
  const [row] = await db
    .select({ quantityOnHand: batches.quantityOnHand })
    .from(batches)
    .where(eq(batches.id, batchId))
    .limit(1);
  if (!row) throw new Error("batch fixture not found");
  return row.quantityOnHand;
}

async function sellableQuantity(batchId: string): Promise<number> {
  const [row] = await db
    .select({ sellableQuantity: sellableQuantitySql() })
    .from(batches)
    .where(eq(batches.id, batchId))
    .limit(1);
  if (!row) throw new Error("batch fixture not found");
  return Number(row.sellableQuantity);
}

async function quarantineRows(batchId: string) {
  return await db
    .select({
      id: stockQuarantine.id,
      refundId: stockQuarantine.refundId,
      quantity: stockQuarantine.quantity,
      status: stockQuarantine.status,
      reason: stockQuarantine.reason,
      createdBy: stockQuarantine.createdBy,
      decidedBy: stockQuarantine.decidedBy,
      decidedAt: stockQuarantine.decidedAt,
    })
    .from(stockQuarantine)
    .where(eq(stockQuarantine.batchId, batchId));
}

async function saleVoidRows(saleId: string) {
  return await db
    .select({
      id: saleVoids.id,
      kind: saleVoids.kind,
      status: saleVoids.status,
      decisionFor: saleVoids.decisionFor,
      confirmedAtCounter: saleVoids.confirmedAtCounter,
      reason: saleVoids.reason,
    })
    .from(saleVoids)
    .where(eq(saleVoids.saleId, saleId));
}

async function refundAcknowledgementRows(refundId: string) {
  return await db
    .select({
      refundId: refundAcknowledgements.refundId,
      acknowledgedBy: refundAcknowledgements.acknowledgedBy,
      note: refundAcknowledgements.note,
      acknowledgedAt: refundAcknowledgements.acknowledgedAt,
    })
    .from(refundAcknowledgements)
    .where(eq(refundAcknowledgements.refundId, refundId));
}

async function auditActions(context: Context) {
  const rows = await db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, context.organizationId),
        eq(auditEvents.branchId, context.branchId),
      ),
    );
  return rows.map((row) => row.action);
}

describe("refunds", () => {
  it("creates held quarantine and leaves sellable stock unchanged", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);

    const result = await requestRefund(
      context.scope,
      context.access,
      sale.saleId,
      REASON,
      true,
    );

    const refundId = expectSuccess(result);
    expect(await batchQuantity(batch.batchId)).toBe(12);
    expect(await sellableQuantity(batch.batchId)).toBe(10);
    expect(await quarantineRows(batch.batchId)).toMatchObject([
      {
        refundId,
        quantity: 2,
        status: "held",
        reason: REASON,
        createdBy: context.userId,
        decidedBy: null,
        decidedAt: null,
      },
    ]);
    expect(await saleVoidRows(sale.saleId)).toMatchObject([
      {
        id: refundId,
        kind: "refund",
        status: "completed",
        decisionFor: null,
        confirmedAtCounter: true,
      },
    ]);
    expect(await auditActions(context)).toContain("sale.refunded");
  });

  it("exports refund and quarantine links in restore order", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    const refundId = expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    await acknowledgeRefund(context.scope, context.access, {
      refundId,
      note: "Reviewed at daily close.",
    });

    const databaseUrl = process.env.TEST_DATABASE_URL;
    if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");
    const temporaryDirectory = mkdtempSync(join(tmpdir(), "refund-export-"));
    const targetDirectory = join(temporaryDirectory, "export");

    try {
      await exportRecords(databaseUrl, context.branchId, targetDirectory);

      const saleVoidLines = readFileSync(
        join(targetDirectory, "sale_voids.csv"),
        "utf8",
      )
        .trimEnd()
        .split(/\r?\n/);
      const saleVoidHeaders = saleVoidLines[0].split(",");
      const refundRow = saleVoidLines
        .slice(1)
        .map((line) => line.split(","))
        .find((row) => row[saleVoidHeaders.indexOf("id")] === refundId);
      expect(refundRow?.[saleVoidHeaders.indexOf("kind")]).toBe("refund");
      expect(
        refundRow?.[saleVoidHeaders.indexOf("confirmed_at_counter")],
      ).toBe("true");

      const quarantineLines = readFileSync(
        join(targetDirectory, "stock_quarantine.csv"),
        "utf8",
      )
        .trimEnd()
        .split(/\r?\n/);
      const quarantineHeaders = quarantineLines[0].split(",");
      const linkedQuarantine = quarantineLines
        .slice(1)
        .map((line) => line.split(","))
        .find(
          (row) =>
            row[quarantineHeaders.indexOf("refund_id")] === refundId,
        );
      expect(linkedQuarantine).toBeDefined();

      const acknowledgementLines = readFileSync(
        join(targetDirectory, "refund_acknowledgements.csv"),
        "utf8",
      )
        .trimEnd()
        .split(/\r?\n/);
      const acknowledgementHeaders = acknowledgementLines[0].split(",");
      const acknowledgementRow = acknowledgementLines
        .slice(1)
        .map((line) => line.split(","))
        .find(
          (row) =>
            row[acknowledgementHeaders.indexOf("refund_id")] === refundId,
        );
      expect(acknowledgementRow).toBeDefined();

      const restoreOrder = readFileSync(
        join(targetDirectory, "restore-order.txt"),
        "utf8",
      ).trimEnd().split(/\r?\n/);
      const saleVoidsIndex = restoreOrder.indexOf("sale_voids.csv");
      expect(restoreOrder[saleVoidsIndex + 1]).toBe(
        "refund_acknowledgements.csv",
      );
      expect(restoreOrder.indexOf("stock_quarantine.csv")).toBeGreaterThan(
        saleVoidsIndex,
      );
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("allows exactly one concurrent refund request for a sale", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);

    const results = await Promise.all([
      requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
      requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toMatchObject([
      {
        ok: false,
        message: "This sale has already been voided or refunded.",
      },
    ]);
    expect(await saleVoidRows(sale.saleId)).toHaveLength(1);
    expect(await quarantineRows(batch.batchId)).toHaveLength(1);
    expect(await batchQuantity(batch.batchId)).toBe(12);
  });

  it("rejects a return that covers only one line of a two-line sale", async () => {
    const context = await createContext();
    const firstBatch = await createBatch(context, 10);
    const secondBatch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, firstBatch, 2);
    const totalPesewas = sale.totalPesewas + 1000;

    await db
      .update(sales)
      .set({ totalPesewas })
      .where(eq(sales.id, sale.saleId));
    await db
      .update(payments)
      .set({ amountPesewas: totalPesewas })
      .where(eq(payments.saleId, sale.saleId));
    await db.insert(saleLines).values({
      id: randomUUID(),
      saleId: sale.saleId,
      medicineId: secondBatch.medicineId,
      batchId: secondBatch.batchId,
      quantity: 1,
      unitPricePesewas: 1000,
      lineTotalPesewas: 1000,
    });

    expectFailure(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
      "Refunds must cover the whole sale.",
    );
    expect(await saleVoidRows(sale.saleId)).toHaveLength(0);
    expect(await quarantineRows(firstBatch.batchId)).toHaveLength(0);
    expect(await batchQuantity(firstBatch.batchId)).toBe(10);
    expect(await batchQuantity(secondBatch.batchId)).toBe(10);
  });

  it("stores one owner acknowledgement for a refund", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    const refundId = expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );

    const acknowledgement = await acknowledgeRefund(
      context.scope,
      context.access,
      { refundId, note: "Reviewed at daily close." },
    );
    expect(acknowledgement.id).toBeTruthy();
    expect(acknowledgement.acknowledgedAt).toBeInstanceOf(Date);
    expect(await refundAcknowledgementRows(refundId)).toMatchObject([
      {
        refundId,
        acknowledgedBy: context.userId,
        note: "Reviewed at daily close.",
      },
    ]);

    const duplicate = await captureError(() =>
      acknowledgeRefund(context.scope, context.access, {
        refundId,
        note: "Reviewed again at close.",
      }),
    );
    expect((duplicate as Error).message).toBe(
      "This refund is already acknowledged.",
    );
    expect(await refundAcknowledgementRows(refundId)).toHaveLength(1);
  });

  it("rejects invalid notes and acknowledgements for voids", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    const voidResult = await requestVoid(
      context.scope,
      context.access,
      sale.saleId,
      "cancelled at counter",
    );
    expect(voidResult.ok).toBe(true);
    if (!voidResult.ok) throw new Error(voidResult.message);

    const invalidNote = await captureError(() =>
      acknowledgeRefund(context.scope, context.access, {
        refundId: voidResult.voidId,
        note: "no",
      }),
    );
    expect(invalidNote).toBeInstanceOf(Error);

    const nonRefund = await captureError(() =>
      acknowledgeRefund(context.scope, context.access, {
        refundId: voidResult.voidId,
        note: "Reviewed at daily close.",
      }),
    );
    expect((nonRefund as Error).message).toBe(
      "Refund not found in this branch.",
    );
    expect(await refundAcknowledgementRows(voidResult.voidId)).toHaveLength(0);
  });

  it("requires sale.refund to acknowledge a refund", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    const refundId = expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const cashier = await createContext({
      organizationId: context.organizationId,
      branchId: context.branchId,
      permissions: [PERMISSIONS.saleCreate],
    });

    const error = await captureError(() =>
      acknowledgeRefund(cashier.scope, cashier.access, {
        refundId,
        note: "Reviewed at daily close.",
      }),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(await refundAcknowledgementRows(refundId)).toHaveLength(0);
  });

  it("lists today's refunds with their acknowledgement state", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    const refundId = expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );

    expect(
      await listRefundsForReview(
        context.scope,
        context.access,
        accraToday(),
      ),
    ).toEqual([
      {
        id: refundId,
        saleNumber: sale.saleNumber,
        amountPesewas: sale.totalPesewas,
        reason: REASON,
        requestedBy: "Refund user",
        completedAt: expect.any(String),
        acknowledgedAt: null,
        note: null,
      },
    ]);

    await acknowledgeRefund(context.scope, context.access, {
      refundId,
      note: "Reviewed at daily close.",
    });
    const reviewed = await listRefundsForReview(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(reviewed[0]).toMatchObject({
      id: refundId,
      acknowledgedAt: expect.any(String),
      note: "Reviewed at daily close.",
    });
  });

  it("does not sell held quarantine units", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 0);
    const sale = await createSaleFixture(context, batch, 1);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );

    const error = await captureError(() =>
      completeSale(context.scope, context.access, {
        idempotencyKey: randomUUID(),
        lines: [{ medicineId: batch.medicineId, quantity: "1" }],
        paymentMethod: "cash",
        tenderedGhs: "100.00",
      }),
    );

    expect((error as Error).message).toBe(
      `Not enough stock for ${batch.medicineName}.`,
    );
    expect(await batchQuantity(batch.batchId)).toBe(1);
    expect(await sellableQuantity(batch.batchId)).toBe(0);
  });

  it("release makes a unit sellable without changing quantity on hand", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    const refundId = expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    const result = await releaseQuarantine(
      context.scope,
      context.access,
      row.id,
    );

    expectQuarantineSuccess(result);
    expect(await batchQuantity(batch.batchId)).toBe(12);
    expect(await sellableQuantity(batch.batchId)).toBe(12);
    expect(row.refundId).toBe(refundId);
    expect(await auditActions(context)).toContain("stock_quarantine.released");

    const saleResult = await completeSale(context.scope, context.access, {
      idempotencyKey: randomUUID(),
      lines: [{ medicineId: batch.medicineId, quantity: "2" }],
      paymentMethod: "cash",
      tenderedGhs: "100.00",
    });
    expect(saleResult.totalPesewas).toBe(2000);
    expect(await batchQuantity(batch.batchId)).toBe(10);
  });

  it("release makes held stock sellable after a failed sale", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 0);
    const sale = await createSaleFixture(context, batch, 1);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    const input = {
      idempotencyKey: randomUUID(),
      lines: [{ medicineId: batch.medicineId, quantity: "1" }],
      paymentMethod: "cash",
      tenderedGhs: "100.00",
    };
    const beforeReleaseError = await captureError(() =>
      completeSale(context.scope, context.access, input),
    );
    expect((beforeReleaseError as Error).message).toBe(
      `Not enough stock for ${batch.medicineName}.`,
    );

    expectQuarantineSuccess(
      await releaseQuarantine(context.scope, context.access, row.id),
    );
    const saleResult = await completeSale(
      context.scope,
      context.access,
      input,
    );
    expect(saleResult.totalPesewas).toBe(1000);
  });

  it("release does not change quantity_on_hand", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");
    const quantityBeforeRelease = await batchQuantity(batch.batchId);

    expectQuarantineSuccess(
      await releaseQuarantine(context.scope, context.access, row.id),
    );

    expect(await batchQuantity(batch.batchId)).toBe(quantityBeforeRelease);
  });

  it("a second release fails without recording another decision", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    expectQuarantineSuccess(
      await releaseQuarantine(context.scope, context.access, row.id),
    );
    const [releasedRow] = await quarantineRows(batch.batchId);
    if (!releasedRow) throw new Error("expected released quarantine row");

    expectFailure(
      await releaseQuarantine(context.scope, context.access, row.id),
      "This quarantine row is not held.",
    );
    const rowsAfterSecondRelease = await quarantineRows(batch.batchId);
    expect(rowsAfterSecondRelease).toHaveLength(1);
    expect(rowsAfterSecondRelease[0]).toMatchObject({
      id: row.id,
      status: "released",
      decidedBy: context.userId,
      decidedAt: releasedRow.decidedAt,
    });
    expect(
      (await auditActions(context)).filter(
        (action) => action === "stock_quarantine.released",
      ),
    ).toHaveLength(1);
  });

  it("destroy reduces stock and points the movement at the quarantine row", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10, shiftedDateString(-1));
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    const result = await destroyQuarantine(
      context.scope,
      context.access,
      row.id,
    );

    expectQuarantineSuccess(result);
    expect(await batchQuantity(batch.batchId)).toBe(10);
    expect(await sellableQuantity(batch.batchId)).toBe(10);
    const movements = await db
      .select({
        movementType: stockMovements.movementType,
        quantityDelta: stockMovements.quantityDelta,
        referenceId: stockMovements.referenceId,
      })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.batchId, batch.batchId),
          eq(stockMovements.movementType, "adjustment"),
        ),
      );
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      movementType: "adjustment",
      quantityDelta: -2,
      referenceId: row.id,
    });
    expect(movements[0]?.referenceId).not.toBe(sale.saleId);
    expect(await auditActions(context)).toContain("stock_quarantine.destroyed");
  });

  it("rejects destroying a held unit that is not expired", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    expectFailure(
      await destroyQuarantine(context.scope, context.access, row.id),
      "Only expired units can be destroyed.",
    );
    expect((await quarantineRows(batch.batchId))[0]?.status).toBe("held");
    expect(await batchQuantity(batch.batchId)).toBe(12);
  });

  it("refuses to destroy an unexpired held unit", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    expectFailure(
      await destroyQuarantine(context.scope, context.access, row.id),
      "Only expired units can be destroyed.",
    );
    expect((await quarantineRows(batch.batchId))[0]?.status).toBe("held");
    expect(await batchQuantity(batch.batchId)).toBe(12);
  });

  it("destroys expired held units with a linked adjustment movement", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10, shiftedDateString(-1));
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    expectQuarantineSuccess(
      await destroyQuarantine(context.scope, context.access, row.id),
    );

    expect(await batchQuantity(batch.batchId)).toBe(10);
    const adjustments = await db
      .select({
        quantityDelta: stockMovements.quantityDelta,
        referenceId: stockMovements.referenceId,
      })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.batchId, batch.batchId),
          eq(stockMovements.movementType, "adjustment"),
        ),
      );
    expect(adjustments).toEqual([
      { quantityDelta: -2, referenceId: row.id },
    ]);
  });

  it("rejects a refund after a void and a void after a refund", async () => {
    const context = await createContext();

    const voidBatch = await createBatch(context, 10);
    const voidSale = await createSaleFixture(context, voidBatch, 2);
    const voidResult = await requestVoid(
      context.scope,
      context.access,
      voidSale.saleId,
      "void reason",
    );
    expect(voidResult.ok).toBe(true);
    expectFailure(
      await requestRefund(
        context.scope,
        context.access,
        voidSale.saleId,
        REASON,
        true,
      ),
      "This sale has already been voided or refunded.",
    );

    const refundBatch = await createBatch(context, 10);
    const refundSale = await createSaleFixture(context, refundBatch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        refundSale.saleId,
        REASON,
        true,
      ),
    );
    expectFailure(
      await requestVoid(
        context.scope,
        context.access,
        refundSale.saleId,
        "later void reason",
      ),
      "This sale has already been voided or refunded.",
    );
  });

  it("requires counter confirmation", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);

    expectFailure(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        false,
      ),
      "Confirm the customer is still at the counter.",
    );
    expectFailure(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        undefined as unknown as boolean,
      ),
      "Confirm the customer is still at the counter.",
    );
    expect(await saleVoidRows(sale.saleId)).toHaveLength(0);
    expect(await quarantineRows(batch.batchId)).toHaveLength(0);
  });

  it("rejects a sale from a previous business day", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2, shiftedDate(-1));

    expectFailure(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
      "Only sales from today can be refunded.",
    );
    expect(await saleVoidRows(sale.saleId)).toHaveLength(0);
    expect(await batchQuantity(batch.batchId)).toBe(10);
  });

  it("rejects release and destroy once a quarantine row is decided", async () => {
    const context = await createContext();

    const releaseBatch = await createBatch(context, 10);
    const releaseSale = await createSaleFixture(context, releaseBatch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        releaseSale.saleId,
        REASON,
        true,
      ),
    );
    const [releasedRow] = await quarantineRows(releaseBatch.batchId);
    if (!releasedRow) throw new Error("expected a quarantine row");
    expectQuarantineSuccess(
      await releaseQuarantine(context.scope, context.access, releasedRow.id),
    );
    expectFailure(
      await releaseQuarantine(context.scope, context.access, releasedRow.id),
      "This quarantine row is not held.",
    );
    expectFailure(
      await destroyQuarantine(context.scope, context.access, releasedRow.id),
      "This quarantine row is not held.",
    );

    const destroyBatch = await createBatch(context, 10, shiftedDateString(-1));
    const destroySale = await createSaleFixture(context, destroyBatch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        destroySale.saleId,
        REASON,
        true,
      ),
    );
    const [destroyedRow] = await quarantineRows(destroyBatch.batchId);
    if (!destroyedRow) throw new Error("expected a quarantine row");
    expectQuarantineSuccess(
      await destroyQuarantine(context.scope, context.access, destroyedRow.id),
    );
    expectFailure(
      await releaseQuarantine(context.scope, context.access, destroyedRow.id),
      "This quarantine row is not held.",
    );
    expectFailure(
      await destroyQuarantine(context.scope, context.access, destroyedRow.id),
      "This quarantine row is not held.",
    );
  });

  it("denies release and destroy to a scope without sale.refund", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    const cashier = await createContext({
      organizationId: context.organizationId,
      branchId: context.branchId,
      permissions: [PERMISSIONS.saleCreate],
    });

    expect(await captureError(() =>
      releaseQuarantine(cashier.scope, cashier.access, row.id),
    )).toBeInstanceOf(ForbiddenError);
    expect(await captureError(() =>
      destroyQuarantine(cashier.scope, cashier.access, row.id),
    )).toBeInstanceOf(ForbiddenError);
    expect((await quarantineRows(batch.batchId))[0]?.status).toBe("held");
  });

  it("cashier cannot release or destroy and access denials are audited", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, 2);
    expectSuccess(
      await requestRefund(
        context.scope,
        context.access,
        sale.saleId,
        REASON,
        true,
      ),
    );
    const [row] = await quarantineRows(batch.batchId);
    if (!row) throw new Error("expected a quarantine row");

    const cashier = await createContext({
      organizationId: context.organizationId,
      branchId: context.branchId,
      permissions: [PERMISSIONS.saleCreate],
    });

    expect(
      await captureError(() =>
        releaseQuarantine(cashier.scope, cashier.access, row.id),
      ),
    ).toBeInstanceOf(ForbiddenError);
    expect(
      await captureError(() =>
        destroyQuarantine(cashier.scope, cashier.access, row.id),
      ),
    ).toBeInstanceOf(ForbiddenError);
    expect((await quarantineRows(batch.batchId))[0]?.status).toBe("held");
    expect(
      (await auditActions(context)).filter(
        (action) => action === "access.denied",
      ),
    ).toHaveLength(2);
  });
});
