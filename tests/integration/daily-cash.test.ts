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
  organizations,
  payments,
  rolePermissions,
  roles,
  saleLines,
  sales,
  stockMovements,
  userBranchAssignments,
  users,
} from "../../db/schema";
import { accraToday } from "../../src/lib/time";
import { branchCodeFromName } from "../../src/lib/sale-number";
import { ForbiddenError } from "../../src/server/data/errors";
import {
  PERMISSIONS,
  type Permission,
} from "../../src/server/data/permissions";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({
  path: join(process.cwd(), "tests", ".env.test"),
  quiet: true,
});
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for daily cash tests");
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
type RecordDailyCashCount =
  typeof import("../../src/server/data/daily-cash")["recordDailyCashCount"];
type GetDailyCashReport =
  typeof import("../../src/server/data/daily-cash")["getDailyCashReport"];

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
let recordDailyCashCount: RecordDailyCashCount;
let getDailyCashReport: GetDailyCashReport;

let branchCodeSequence = 0;
const REASON = "customer changed mind";

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ requireBranch } = await import("../../src/server/data/scope"));
  ({ requestVoid } = await import("../../src/server/data/sale-void"));
  ({ recordCashMoneyBack } = await import("../../src/server/data/money-backs"));
  ({ recordDailyCashCount, getDailyCashReport } = await import(
    "../../src/server/data/daily-cash"
  ));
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
  options: {
    limitPesewas?: number;
    permissions?: readonly Permission[];
  } = {},
): Promise<Context> {
  const permissions = options.permissions ?? [
    PERMISSIONS.saleCreate,
    PERMISSIONS.saleVoid,
    PERMISSIONS.reportViewBranch,
  ];
  const organizationId = randomUUID();
  await db.insert(organizations).values({
    id: organizationId,
    name: `daily-cash-org-${randomUUID()}`,
  });

  const branchId = randomUUID();
  const suffix = String.fromCharCode(65 + (branchCodeSequence++ % 26));
  const branchName = `daily-cash-branch-${randomUUID()}-${suffix}`;
  await db.insert(branches).values({
    id: branchId,
    organizationId,
    name: branchName,
    branchCode: branchCodeFromName(branchName),
    digitalAddress: `daily-cash-addr-${randomUUID()}`,
    licenceNumber: randomUUID(),
    licenceExpiresOn: shiftedDateString(365),
  });

  const roleId = randomUUID();
  await db.insert(roles).values({
    id: roleId,
    organizationId,
    code: `daily-cash-role-${randomUUID()}`,
    name: "Daily cash role",
  });
  for (const permission of permissions) {
    await db.insert(rolePermissions).values({ roleId, permission });
  }

  const userId = randomUUID();
  await db.insert(users).values({
    id: userId,
    organizationId,
    email: `daily-cash-user-${randomUUID()}@example.com`,
    fullName: "Daily cash user",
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
    name: `daily-cash-medicine-${randomUUID()}`,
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
    batchNumber: `daily-cash-batch-${randomUUID()}`,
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
    tenderedPesewas?: number;
  },
): Promise<SaleFixture> {
  const saleId = randomUUID();
  const saleNumber = `DC-${randomUUID()}`;
  const createdAt = new Date();
  await db.insert(sales).values({
    id: saleId,
    organizationId: context.organizationId,
    branchId: context.branchId,
    cashierId: context.userId,
    idempotencyKey: `daily-cash-idem-${randomUUID()}`,
    saleNumber,
    totalPesewas: options.totalPesewas,
    paymentMethod: "cash",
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
    amountPesewas: options.tenderedPesewas ?? options.totalPesewas,
    method: "cash",
    reference: null,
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

describe("daily cash", () => {
  it("a: cash sale of 1850 tendered at 2000 expects 1850, not 2000", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 1850,
      quantity: 1,
      tenderedPesewas: 2000,
    });

    const [payment] = await db
      .select({ amountPesewas: payments.amountPesewas })
      .from(payments)
      .where(eq(payments.saleId, sale.saleId));
    expect(payment?.amountPesewas).toBe(2000);

    const report = await getDailyCashReport(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(report.cashSalesPesewas).toBe(1850);
    expect(report.cashMoneyBackPesewas).toBe(0);
    expect(report.expectedPesewas).toBe(1850);
  });

  it("b: matched cash money-back of 1850 drops expected to 0", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 1850,
      quantity: 1,
    });
    await autoVoid(context, sale.saleId);

    const result = await recordCashMoneyBack(context.scope, context.access, {
      saleNumber: sale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: 1850,
    });
    expect(result.status).toBe("matched");

    const report = await getDailyCashReport(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(report.cashSalesPesewas).toBe(1850);
    expect(report.cashMoneyBackPesewas).toBe(1850);
    expect(report.expectedPesewas).toBe(0);
  });

  it("c: flagged cash money-back of 1850 leaves expected unchanged and a count of 0 has difference -1850", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    const sale = await createSaleFixture(context, batch, {
      totalPesewas: 1850,
      quantity: 1,
    });

    const result = await recordCashMoneyBack(context.scope, context.access, {
      saleNumber: sale.saleNumber,
      occurredAt: new Date(),
      amountPesewas: 1850,
    });
    expect(result.status).toBe("flagged");

    const before = await getDailyCashReport(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(before.expectedPesewas).toBe(1850);
    expect(before.flaggedCashTotalPesewas).toBe(1850);
    expect(before.flaggedCashEntries).toHaveLength(1);
    expect(before.flaggedCashEntries[0]?.saleNumber).toBeNull();

    await recordDailyCashCount(context.scope, context.access, {
      businessDate: accraToday(),
      countedPesewas: 0,
    });
    const after = await getDailyCashReport(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(after.countedPesewas).toBe(0);
    expect(after.differencePesewas).toBe(-1850);
  });

  it("d: a count equal to expected has difference 0", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    await createSaleFixture(context, batch, {
      totalPesewas: 1850,
      quantity: 1,
    });

    const saved = await recordDailyCashCount(context.scope, context.access, {
      businessDate: accraToday(),
      countedPesewas: 1850,
    });
    expect(saved.expectedPesewas).toBe(1850);
    expect(saved.differencePesewas).toBe(0);

    const report = await getDailyCashReport(
      context.scope,
      context.access,
      accraToday(),
    );
    expect(report.countedPesewas).toBe(1850);
    expect(report.differencePesewas).toBe(0);
  });

  it("e: a second count for the same day throws the exact message", async () => {
    const context = await createContext();
    const batch = await createBatch(context, 10);
    await createSaleFixture(context, batch, {
      totalPesewas: 1850,
      quantity: 1,
    });
    const input = { businessDate: accraToday(), countedPesewas: 1850 };
    await recordDailyCashCount(context.scope, context.access, input);

    const error = await captureError(() =>
      recordDailyCashCount(context.scope, context.access, input),
    );
    expect((error as Error).message).toBe(
      "A cash count is already recorded for this day.",
    );
  });

  it("f: recording a past date throws the exact message", async () => {
    const context = await createContext();
    const error = await captureError(() =>
      recordDailyCashCount(context.scope, context.access, {
        businessDate: shiftedDateString(-1),
        countedPesewas: 0,
      }),
    );
    expect((error as Error).message).toBe(
      "A cash count can only be recorded for today.",
    );
  });

  it("g: a scope without reportViewBranch cannot read getDailyCashReport", async () => {
    const context = await createContext({
      permissions: [PERMISSIONS.saleCreate],
    });
    const error = await captureError(() =>
      getDailyCashReport(context.scope, context.access, accraToday()),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
  });
});
