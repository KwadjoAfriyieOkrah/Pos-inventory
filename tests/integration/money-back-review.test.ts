import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { config as loadDotenv } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  auditEvents,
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
  throw new Error("TEST_DATABASE_URL is required for money-back review tests");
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
type SaleValidationErrorClass =
  typeof import("../../src/server/data/sales")["SaleValidationError"];
type RecordMomoMoneyBack =
  typeof import("../../src/server/data/money-backs")["recordMomoMoneyBack"];
type AcknowledgeFlaggedMoneyBack =
  typeof import("../../src/server/data/money-back-review")["acknowledgeFlaggedMoneyBack"];
type ListUnacknowledgedFlaggedMoneyBacks =
  typeof import("../../src/server/data/money-back-review")["listUnacknowledgedFlaggedMoneyBacks"];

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
let SaleValidationError: SaleValidationErrorClass;
let recordMomoMoneyBack: RecordMomoMoneyBack;
let acknowledgeFlaggedMoneyBack: AcknowledgeFlaggedMoneyBack;
let listUnacknowledgedFlaggedMoneyBacks: ListUnacknowledgedFlaggedMoneyBacks;

let branchCodeSequence = 0;
const REASON = "customer changed mind";

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ requireBranch } = await import("../../src/server/data/scope"));
  ({ requestVoid } = await import("../../src/server/data/sale-void"));
  ({ SaleValidationError } = await import("../../src/server/data/sales"));
  ({ recordMomoMoneyBack } = await import("../../src/server/data/money-backs"));
  ({ acknowledgeFlaggedMoneyBack, listUnacknowledgedFlaggedMoneyBacks } =
    await import("../../src/server/data/money-back-review"));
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
    PERMISSIONS.saleRefund,
  ];
  const organizationId = randomUUID();
  await db.insert(organizations).values({
    id: organizationId,
    name: `review-org-${randomUUID()}`,
  });

  const branchId = randomUUID();
  const suffix = String.fromCharCode(65 + (branchCodeSequence++ % 26));
  const branchName = `review-branch-${randomUUID()}-${suffix}`;
  await db.insert(branches).values({
    id: branchId,
    organizationId,
    name: branchName,
    branchCode: branchCodeFromName(branchName),
    digitalAddress: `review-addr-${randomUUID()}`,
    licenceNumber: randomUUID(),
    licenceExpiresOn: shiftedDateString(365),
  });

  const roleId = randomUUID();
  await db.insert(roles).values({
    id: roleId,
    organizationId,
    code: `review-role-${randomUUID()}`,
    name: "Review role",
  });
  for (const permission of permissions) {
    await db.insert(rolePermissions).values({ roleId, permission });
  }

  const userId = randomUUID();
  await db.insert(users).values({
    id: userId,
    organizationId,
    email: `review-user-${randomUUID()}@example.com`,
    fullName: "Review user",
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
    name: `review-medicine-${randomUUID()}`,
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
    batchNumber: `review-batch-${randomUUID()}`,
    expiryDate: shiftedDateString(60),
    unitCostPesewas: 500,
    quantityOnHand,
  });
  return { batchId, medicineId };
}

async function createSaleFixture(
  context: Context,
  batch: { batchId: string; medicineId: string },
  options: {
    totalPesewas: number;
    quantity: number;
    reference?: string;
  },
): Promise<{ saleId: string; medicineId: string }> {
  const saleId = randomUUID();
  await db.insert(sales).values({
    id: saleId,
    organizationId: context.organizationId,
    branchId: context.branchId,
    cashierId: context.userId,
    idempotencyKey: `review-idem-${randomUUID()}`,
    saleNumber: `RV-${randomUUID()}`,
    totalPesewas: options.totalPesewas,
    paymentMethod: "momo",
    createdAt: new Date(),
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
    method: "momo",
    reference: options.reference ?? `PAY-${randomUUID().slice(0, 12)}`,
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
  return { saleId, medicineId: batch.medicineId };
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

async function createFlaggedEntry(
  context: Context,
  occurredAt: Date = new Date(),
): Promise<string> {
  const result = await recordMomoMoneyBack(context.scope, context.access, {
    originalReference: `NOPE-${randomUUID().slice(0, 12)}`,
    refundReference: `REF-${randomUUID().slice(0, 12)}`,
    occurredAt,
    medicineId: randomUUID(),
    amountPesewas: 5000,
  });
  expect(result.status).toBe("flagged");
  expect(result.message).toBe("No MoMo sale matches this ID.");
  return result.id;
}

async function createMatchedEntry(context: Context): Promise<string> {
  const batch = await createBatch(context, 50);
  const originalReference = `ORIG-${randomUUID().slice(0, 12)}`;
  const sale = await createSaleFixture(context, batch, {
    totalPesewas: 5000,
    quantity: 5,
    reference: originalReference,
  });
  await autoVoid(context, sale.saleId);
  const result = await recordMomoMoneyBack(context.scope, context.access, {
    originalReference,
    refundReference: `REF-${randomUUID().slice(0, 12)}`,
    occurredAt: new Date(),
    medicineId: sale.medicineId,
    amountPesewas: 5000,
  });
  expect(result.status).toBe("matched");
  return result.id;
}

describe("money-back review", () => {
  it("a: owner acknowledges a flagged entry and it leaves the unreviewed list", async () => {
    const context = await createContext();
    const moneyBackId = await createFlaggedEntry(context);

    const result = await acknowledgeFlaggedMoneyBack(
      context.scope,
      context.access,
      { moneyBackId, note: "Reviewed and approved" },
    );

    expect(result.id).toBeTruthy();
    expect(result.acknowledgedAt).toBeInstanceOf(Date);
    const remaining = await listUnacknowledgedFlaggedMoneyBacks(
      context.scope,
      context.access,
    );
    expect(remaining.map((row) => row.id)).not.toContain(moneyBackId);
  });

  it("b: the sale_money_backs row is unchanged after acknowledgement", async () => {
    const context = await createContext();
    const moneyBackId = await createFlaggedEntry(context);
    const beforeRows = await db
      .select({
        matchStatus: saleMoneyBacks.matchStatus,
        amountPesewas: saleMoneyBacks.amountPesewas,
        flagReason: saleMoneyBacks.flagReason,
      })
      .from(saleMoneyBacks)
      .where(eq(saleMoneyBacks.id, moneyBackId));

    await acknowledgeFlaggedMoneyBack(context.scope, context.access, {
      moneyBackId,
      note: "Reviewed and approved",
    });

    const afterRows = await db
      .select({
        matchStatus: saleMoneyBacks.matchStatus,
        amountPesewas: saleMoneyBacks.amountPesewas,
        flagReason: saleMoneyBacks.flagReason,
      })
      .from(saleMoneyBacks)
      .where(eq(saleMoneyBacks.id, moneyBackId));
    expect(afterRows).toEqual(beforeRows);
  });

  it("c: acknowledging the same entry twice throws the exact message", async () => {
    const context = await createContext();
    const moneyBackId = await createFlaggedEntry(context);
    const input = { moneyBackId, note: "Reviewed and approved" };
    await acknowledgeFlaggedMoneyBack(context.scope, context.access, input);

    const error = await captureError(() =>
      acknowledgeFlaggedMoneyBack(context.scope, context.access, input),
    );
    expect((error as Error).message).toBe("This entry is already acknowledged.");
  });

  it("d: acknowledging a matched entry throws the exact message", async () => {
    const context = await createContext({ limitPesewas: 10000 });
    const moneyBackId = await createMatchedEntry(context);

    const error = await captureError(() =>
      acknowledgeFlaggedMoneyBack(context.scope, context.access, {
        moneyBackId,
        note: "Reviewed and approved",
      }),
    );
    expect((error as Error).message).toBe(
      "Only flagged entries need acknowledgement.",
    );
  });

  it("e: a note of 4 characters throws a validation error and writes no row", async () => {
    const context = await createContext();
    const moneyBackId = await createFlaggedEntry(context);

    const error = await captureError(() =>
      acknowledgeFlaggedMoneyBack(context.scope, context.access, {
        moneyBackId,
        note: "abcd",
      }),
    );
    expect(error).toBeInstanceOf(SaleValidationError);

    const rows = await db
      .select({ id: moneyBackAcknowledgements.id })
      .from(moneyBackAcknowledgements)
      .where(eq(moneyBackAcknowledgements.moneyBackId, moneyBackId));
    expect(rows).toHaveLength(0);
  });

  it("f: a cashier without saleRefund cannot acknowledge and access.denied is audited", async () => {
    const context = await createContext({
      permissions: [PERMISSIONS.saleCreate],
    });
    const moneyBackId = await createFlaggedEntry(context);

    const error = await captureError(() =>
      acknowledgeFlaggedMoneyBack(context.scope, context.access, {
        moneyBackId,
        note: "Reviewed and approved",
      }),
    );
    expect(error).toBeInstanceOf(ForbiddenError);

    const rows = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, context.organizationId),
          eq(auditEvents.action, "access.denied"),
          eq(auditEvents.entityId, context.branchId),
        ),
      );
    expect(rows).toHaveLength(1);
  });

  it("g: the list returns unacknowledged flagged entries only, ordered by occurred_at", async () => {
    const context = await createContext();
    const base = Date.now();
    const earliestId = await createFlaggedEntry(
      context,
      new Date(base - 3 * 60 * 60 * 1000),
    );
    const acknowledgedId = await createFlaggedEntry(
      context,
      new Date(base - 2 * 60 * 60 * 1000),
    );
    const latestId = await createFlaggedEntry(
      context,
      new Date(base - 60 * 60 * 1000),
    );
    await acknowledgeFlaggedMoneyBack(context.scope, context.access, {
      moneyBackId: acknowledgedId,
      note: "Reviewed and approved",
    });

    const rows = await listUnacknowledgedFlaggedMoneyBacks(
      context.scope,
      context.access,
    );
    expect(rows.map((row) => row.id)).toEqual([earliestId, latestId]);
    expect(rows[0]?.occurredAt).toBe(new Date(base - 3 * 60 * 60 * 1000).toISOString());
  });

  it("h: acknowledgement writes exactly one money_back.acknowledged audit row", async () => {
    const context = await createContext();
    const moneyBackId = await createFlaggedEntry(context);

    await acknowledgeFlaggedMoneyBack(context.scope, context.access, {
      moneyBackId,
      note: "Reviewed and approved",
    });

    const rows = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, context.organizationId),
          eq(auditEvents.branchId, context.branchId),
          eq(auditEvents.action, "money_back.acknowledged"),
          eq(auditEvents.entityId, moneyBackId),
        ),
      );
    expect(rows).toHaveLength(1);
  });
});
