import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { config as loadDotenv } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  batches,
  branchSettings,
  branches,
  medicines,
  moneyBackAcknowledgements,
  organizations,
  payments,
  rolePermissions,
  roles,
  saleLines,
  saleMoneyBacks,
  sales,
  stockMovements,
  userBranchAssignments,
  users,
} from "../../db/schema";
import { accraToday } from "../../src/lib/time";
import { branchCodeFromName } from "../../src/lib/sale-number";
import { PERMISSIONS } from "../../src/server/data/permissions";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({
  path: join(process.cwd(), "tests", ".env.test"),
  quiet: true,
});
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for money-back tests");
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
type RequestVoid = typeof import("../../src/server/data/sale-void")["requestVoid"];
type RecordCashMoneyBack =
  typeof import("../../src/server/data/money-backs")["recordCashMoneyBack"];
type RecordMomoMoneyBack =
  typeof import("../../src/server/data/money-backs")["recordMomoMoneyBack"];
type GetDailyMoneyBackReport =
  typeof import("../../src/server/data/money-backs")["getDailyMoneyBackReport"];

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
let requestVoid: RequestVoid;
let recordCashMoneyBack: RecordCashMoneyBack;
let recordMomoMoneyBack: RecordMomoMoneyBack;
let getDailyMoneyBackReport: GetDailyMoneyBackReport;

let branchCodeSequence = 0;
const REASON = "customer changed mind";

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ requireBranch } = await import("../../src/server/data/scope"));
  ({ requestVoid } = await import("../../src/server/data/sale-void"));
  ({ recordCashMoneyBack, recordMomoMoneyBack, getDailyMoneyBackReport } =
    await import("../../src/server/data/money-backs"));
});

afterAll(async () => {
  if (pool) await pool.end();
});

function shiftedDateString(days: number): string {
  const shifted = new Date(`${accraToday()}T12:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

async function captureError(run: () => unknown | Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

interface Context {
  organizationId: string;
  branchId: string;
  userId: string;
  scope: DataScope;
  access: AuthorizedBranch;
}

async function createContext(
  options: { limitPesewas?: number } = {},
): Promise<Context> {
  const organizationId = randomUUID();
  await db.insert(organizations).values({
    id: organizationId,
    name: `money-back-org-${randomUUID()}`,
  });

  const branchId = randomUUID();
  const suffix = String.fromCharCode(65 + (branchCodeSequence++ % 26));
  const branchName = `money-back-branch-${randomUUID()}-${suffix}`;
  await db.insert(branches).values({
    id: branchId,
    organizationId,
    name: branchName,
    branchCode: branchCodeFromName(branchName),
    digitalAddress: `money-back-addr-${randomUUID()}`,
    licenceNumber: randomUUID(),
    licenceExpiresOn: shiftedDateString(365),
  });

  const roleId = randomUUID();
  await db.insert(roles).values({
    id: roleId,
    organizationId,
    code: `money-back-role-${randomUUID()}`,
    name: "Money back role",
  });
  for (const permission of [PERMISSIONS.saleCreate, PERMISSIONS.saleVoid]) {
    await db.insert(rolePermissions).values({ roleId, permission });
  }

  const userId = randomUUID();
  await db.insert(users).values({
    id: userId,
    organizationId,
    email: `money-back-user-${randomUUID()}@example.com`,
    fullName: "Money back user",
  });
  await db.insert(userBranchAssignments).values({
    organizationId,
    userId,
    branchId,
    roleId,
  });

  if (options.limitPesewas !== undefined) {
    await db.insert(branchSettings).values({
      branchId,
      organizationId,
      voidAutoApproveLimitPesewas: options.limitPesewas,
    });
  }

  const scope = await loadScope(userId, organizationId);
  const access = await requireBranch(scope, branchId, PERMISSIONS.saleCreate);
  return { organizationId, branchId, userId, scope, access };
}

async function createBatch(
  context: Context,
  quantityOnHand: number,
): Promise<{ batchId: string; medicineId: string }> {
  const medicineId = randomUUID();
  await db.insert(medicines).values({
    id: medicineId,
    organizationId: context.organizationId,
    name: `money-back-medicine-${randomUUID()}`,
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
    batchNumber: `money-back-batch-${randomUUID()}`,
    expiryDate: shiftedDateString(60),
    unitCostPesewas: 500,
    quantityOnHand,
  });
  return { batchId, medicineId };
}

interface SaleFixture {
  saleId: string;
  saleNumber: string;
  medicineId: string;
  totalPesewas: number;
}

async function createSaleFixture(
  context: Context,
  batch: { batchId: string; medicineId: string },
  options: {
    totalPesewas: number;
    quantity: number;
    paymentMethod?: "cash" | "momo";
    reference?: string;
  },
): Promise<SaleFixture> {
  const saleId = randomUUID();
  const saleNumber = `MB-${randomUUID()}`;
  const createdAt = new Date();
  const paymentMethod = options.paymentMethod ?? "cash";
  await db.insert(sales).values({
    id: saleId,
    organizationId: context.organizationId,
    branchId: context.branchId,
    cashierId: context.userId,
    idempotencyKey: `money-back-idem-${randomUUID()}`,
    saleNumber,
    totalPesewas: options.totalPesewas,
    paymentMethod,
    createdAt,
  });
  await db.insert(saleLines).values({
    id: randomUUID(),
    saleId,
    medicineId: batch.medicineId,
    batchId: batch.batchId,
    quantity: options.quantity,
    unitPricePesewas: options.totalPesewas / options.quantity,
    lineTotalPesewas: options.totalPesewas,
  });
  await db.insert(payments).values({
    id: randomUUID(),
    saleId,
    amountPesewas: options.totalPesewas,
    method: paymentMethod,
    reference: options.reference ?? null,
  });
  await db.insert(stockMovements).values({
    id: randomUUID(),
    organizationId: context.organizationId,
    branchId: context.branchId,
    batchId: batch.batchId,
    movementType: "sale",
    quantityDelta: -options.quantity,
    referenceId: saleId,
    createdBy: context.userId,
  });
  return {
    saleId,
    saleNumber,
    medicineId: batch.medicineId,
    totalPesewas: options.totalPesewas,
  };
}

async function autoVoid(context: Context, saleId: string): Promise<string> {
  const result = await requestVoid(
    context.scope,
    context.access,
    saleId,
    REASON,
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  expect(result.status).toBe("completed");
  return result.voidId;
}

async function moneyBackRows(saleId: string) {
  return db
    .select()
    .from(saleMoneyBacks)
    .where(eq(saleMoneyBacks.saleId, saleId));
}

describe("money backs", () => {
  it("a: cash money-back with an approved auto-void is matched", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
    });
    const voidId = await autoVoid(context, sale.saleId);

    const result = await recordCashMoneyBack(context.scope, context.access, {
      saleNumber: sale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: sale.totalPesewas,
    });

    expect(result.status).toBe("matched");
    const rows = await moneyBackRows(sale.saleId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.matchStatus).toBe("matched");
    expect(rows[0]?.voidId).toBe(voidId);
    expect(rows[0]?.method).toBe("cash");
  });

  it("b: cash money-back with no void is flagged with the exact reason", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 50);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
    });

    const result = await recordCashMoneyBack(context.scope, context.access, {
      saleNumber: sale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: sale.totalPesewas,
    });

    expect(result.status).toBe("flagged");
    expect(result.message).toBe("No approved void for this sale.");
    const rows = await db
      .select()
      .from(saleMoneyBacks)
      .where(eq(saleMoneyBacks.id, result.id));
    expect(rows[0]?.flagReason).toBe("No approved void for this sale.");
    expect(rows[0]?.saleId).toBeNull();
    expect(rows[0]?.voidId).toBeNull();
    expect(rows[0]?.medicineId).toBeNull();
  });

  it("c: MoMo entry with exact ID, medicine, amount, and approved void is matched", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
    const refundReference = `REF-${randomUUID().slice(0, 12)}`;
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
      paymentMethod: "momo",
      reference: originalReference,
    });
    const voidId = await autoVoid(context, sale.saleId);

    const result = await recordMomoMoneyBack(context.scope, context.access, {
      originalReference,
      refundReference,
      occurredAt: new Date(),
      medicineId: sale.medicineId,
      amountPesewas: sale.totalPesewas,
    });

    expect(result.status).toBe("matched");
    const rows = await moneyBackRows(sale.saleId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.voidId).toBe(voidId);
    expect(rows[0]?.originalReference).toBe(originalReference);
    expect(rows[0]?.refundReference).toBe(refundReference);
  });

  it("d: MoMo entry with a wrong ID is flagged", async () => {
    const context = await createContext();
    const result = await recordMomoMoneyBack(context.scope, context.access, {
      originalReference: `NOPE-${randomUUID().slice(0, 12)}`,
      refundReference: `REF-${randomUUID().slice(0, 12)}`,
      occurredAt: new Date(),
      medicineId: randomUUID(),
      amountPesewas: 5000,
    });

    expect(result.status).toBe("flagged");
    expect(result.message).toBe("No MoMo sale matches this ID.");
    const rows = await db
      .select()
      .from(saleMoneyBacks)
      .where(eq(saleMoneyBacks.id, result.id));
    expect(rows[0]?.originalReference).toBeTruthy();
    expect(rows[0]?.refundReference).toBeTruthy();
  });

  it("e: MoMo ID with medicine not on the sale is flagged", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 50);
    const otherBatch = await createBatch(context, 50);
    const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
    await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
      paymentMethod: "momo",
      reference: originalReference,
    });

    const result = await recordMomoMoneyBack(context.scope, context.access, {
      originalReference,
      refundReference: `REF-${randomUUID().slice(0, 12)}`,
      occurredAt: new Date(),
      medicineId: otherBatch.medicineId,
      amountPesewas: 5000,
    });

    expect(result.status).toBe("flagged");
    expect(result.message).toBe("Medicine is not on that sale.");
  });

  it("f: MoMo entry with a wrong amount is flagged", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 50);
    const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
    await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
      paymentMethod: "momo",
      reference: originalReference,
    });

    const result = await recordMomoMoneyBack(context.scope, context.access, {
      originalReference,
      refundReference: `REF-${randomUUID().slice(0, 12)}`,
      occurredAt: new Date(),
      medicineId: batch.medicineId,
      amountPesewas: 4999,
    });

    expect(result.status).toBe("flagged");
    expect(result.message).toBe("Amount differs from the sale total.");
  });

  it("g: the same MoMo refund ID entered twice throws the duplicate message", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
    const refundReference = `REF-${randomUUID().slice(0, 12)}`;
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
      paymentMethod: "momo",
      reference: originalReference,
    });
    await autoVoid(context, sale.saleId);
    const input = {
      originalReference,
      refundReference,
      occurredAt: new Date(),
      medicineId: sale.medicineId,
      amountPesewas: sale.totalPesewas,
    };

    expect(
      (await recordMomoMoneyBack(context.scope, context.access, input)).status,
    ).toBe("matched");
    const error = await captureError(() =>
      recordMomoMoneyBack(context.scope, context.access, input),
    );
    expect((error as Error).message).toBe(
      "This MoMo refund ID is already recorded.",
    );
  });

  it("h: one approved void cannot take two money-backs (throws)", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
    });
    await autoVoid(context, sale.saleId);
    const input = {
      saleNumber: sale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: sale.totalPesewas,
    };

    expect(
      (await recordCashMoneyBack(context.scope, context.access, input)).status,
    ).toBe("matched");
    const error = await captureError(() =>
      recordCashMoneyBack(context.scope, context.access, input),
    );
    expect((error as Error).message).toBe(
      "This void already has a money-back.",
    );
  });

  it("i: daily report net excludes matched money-backs but not flagged amounts", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const cashBatch = await createBatch(context, 50);
    const momoBatch = await createBatch(context, 50);
    const cashSale = await createSaleFixture(context, cashBatch, {
      totalPesewas: 5000,
      quantity: 5,
    });
    const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
    const momoSale = await createSaleFixture(context, momoBatch, {
      totalPesewas: 3000,
      quantity: 3,
      paymentMethod: "momo",
      reference: originalReference,
    });
    await autoVoid(context, cashSale.saleId);
    await autoVoid(context, momoSale.saleId);

    await recordCashMoneyBack(context.scope, context.access, {
      saleNumber: cashSale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: 5000,
    });
    await recordMomoMoneyBack(context.scope, context.access, {
      originalReference,
      refundReference: `REF-${randomUUID().slice(0, 12)}`,
      occurredAt: new Date(),
      medicineId: momoSale.medicineId,
      amountPesewas: 3000,
    });
    await recordMomoMoneyBack(context.scope, context.access, {
      originalReference: `NOPE-${randomUUID().slice(0, 12)}`,
      refundReference: `FLAGGED-${randomUUID().slice(0, 12)}`,
      occurredAt: new Date(),
      medicineId: randomUUID(),
      amountPesewas: 7000,
    });

    const report = await getDailyMoneyBackReport(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(report.grossPesewas).toBe(8000);
    expect(report.cashMoneyBackPesewas).toBe(5000);
    expect(report.momoMoneyBackPesewas).toBe(3000);
    expect(report.netPesewas).toBe(0);
    expect(report.flaggedCount).toBe(1);
    expect(report.flagged[0]?.amountPesewas).toBe(7000);
    expect(report.flagged[0]?.flagReason).toBe("No MoMo sale matches this ID.");
  });

  it("j: a cash entry dated yesterday is rejected and writes no row", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
    });
    await autoVoid(context, sale.saleId);

    const error = await captureError(() =>
      recordCashMoneyBack(context.scope, context.access, {
        saleNumber: sale.saleNumber,
        occurredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        amountPesewas: sale.totalPesewas,
      }),
    );

    expect((error as Error).message).toBe("A money-back must be dated today.");
    expect(await moneyBackRows(sale.saleId)).toHaveLength(0);
  });

  it("k: a MoMo entry dated yesterday is rejected and writes no row", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
      paymentMethod: "momo",
      reference: originalReference,
    });
    await autoVoid(context, sale.saleId);

    const error = await captureError(() =>
      recordMomoMoneyBack(context.scope, context.access, {
        originalReference,
        refundReference: `REF-${randomUUID().slice(0, 12)}`,
        occurredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        medicineId: sale.medicineId,
        amountPesewas: sale.totalPesewas,
      }),
    );

    expect((error as Error).message).toBe("A money-back must be dated today.");
    expect(await moneyBackRows(sale.saleId)).toHaveLength(0);
  });

  it("l: a cash entry dated now with an approved void is matched", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 50);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 5000,
      quantity: 5,
    });
    await autoVoid(context, sale.saleId);

    const result = await recordCashMoneyBack(context.scope, context.access, {
      saleNumber: sale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: sale.totalPesewas,
    });

    expect(result.status).toBe("matched");
  });

  it("m: daily report shows acknowledgement state for flagged entries", async () => {
    const context = await createContext();
    const acknowledgedRef = `ACK-${randomUUID().slice(0, 12)}`;
    const awaitingRef = `WAIT-${randomUUID().slice(0, 12)}`;
    const note = "Reviewed by owner";

    await recordMomoMoneyBack(context.scope, context.access, {
      originalReference: `NOPE-${randomUUID().slice(0, 12)}`,
      refundReference: acknowledgedRef,
      occurredAt: new Date(),
      medicineId: randomUUID(),
      amountPesewas: 7000,
    });
    await recordMomoMoneyBack(context.scope, context.access, {
      originalReference: `NOPE-${randomUUID().slice(0, 12)}`,
      refundReference: awaitingRef,
      occurredAt: new Date(),
      medicineId: randomUUID(),
      amountPesewas: 8000,
    });

    const [acknowledgedRow] = await db
      .select({ id: saleMoneyBacks.id })
      .from(saleMoneyBacks)
      .where(eq(saleMoneyBacks.refundReference, acknowledgedRef));
    if (!acknowledgedRow) throw new Error("Acknowledged row was not created.");

    await db.insert(moneyBackAcknowledgements).values({
      id: randomUUID(),
      organizationId: context.organizationId,
      branchId: context.branchId,
      moneyBackId: acknowledgedRow.id,
      acknowledgedBy: context.userId,
      note,
      acknowledgedAt: new Date(),
    });

    const report = await getDailyMoneyBackReport(
      context.scope,
      context.access,
      accraToday(),
    );
    const acknowledged = report.flagged.find(
      (row) => row.refundReference === acknowledgedRef,
    );
    const awaiting = report.flagged.find(
      (row) => row.refundReference === awaitingRef,
    );

    expect(report.flaggedCount).toBe(2);
    expect(acknowledged?.acknowledgedAt).toBeInstanceOf(Date);
    expect(acknowledged?.acknowledgedNote).toBe(note);
    expect(awaiting?.acknowledgedAt).toBeNull();
    expect(awaiting?.acknowledgedNote).toBeNull();
  });
});
