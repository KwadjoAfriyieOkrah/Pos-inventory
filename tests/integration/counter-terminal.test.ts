import { randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  batches,
  branches,
  medicines,
  organizations,
  rolePermissions,
  roles,
  stockMovements,
  terminals,
  userBranchAssignments,
  users,
} from "../../db/schema";
import { branchCodeFromName } from "../../src/lib/sale-number";
import { PERMISSIONS } from "../../src/server/data/permissions";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ path: "tests/.env.test", quiet: true });
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for counter terminal tests");
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
if (
  new URL(process.env.DATABASE_URL).pathname.replace(/^\/+/, "") !== "pos_test"
) {
  throw new Error("Refusing to run: DATABASE_URL must point to pos_test.");
}

const harness = vi.hoisted(() => ({
  terminalToken: undefined as string | undefined,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", async () => {
  const real = await import("../../src/lib/env");
  return { env: real.env };
});
vi.mock("@/lib/time", async () => await import("../../src/lib/time"));
vi.mock("@/lib/money", async () => await import("../../src/lib/money"));
vi.mock(
  "@/lib/sale-number",
  async () => await import("../../src/lib/sale-number"),
);
vi.mock(
  "@/server/db/client",
  async () => await import("../../src/server/db/client"),
);
vi.mock(
  "@/server/auth/terminal",
  async () => await import("../../src/server/auth/terminal"),
);
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "pos_terminal" && harness.terminalToken
        ? { name, value: harness.terminalToken }
        : undefined,
  }),
}));

type DbClient = typeof import("../../src/server/db/client")["db"];
type DataScope = import("../../src/server/data/scope").DataScope;
type AuthorizedBranch = import("../../src/server/data/scope").AuthorizedBranch;
type CompleteSale = typeof import("../../src/server/data/sales")["completeSale"];
type RequestVoid = typeof import("../../src/server/data/sale-void")["requestVoid"];
type ApproveVoid = typeof import("../../src/server/data/sale-void")["approveVoid"];
type RequireBranch = typeof import("../../src/server/data/scope")["requireBranch"];
type LoadScope = typeof import("../../src/server/auth/scope")["loadScope"];
type GenerateTerminalToken =
  typeof import("../../src/server/auth/terminal")["generateTerminalToken"];
type HashTerminalToken =
  typeof import("../../src/server/auth/terminal")["hashTerminalToken"];
type CounterTerminalRequiredErrorClass =
  typeof import("../../src/server/auth/terminal")["CounterTerminalRequiredError"];

let db: DbClient;
let pool: typeof import("../../src/server/db/client")["pool"];
let completeSale: CompleteSale;
let requestVoid: RequestVoid;
let approveVoid: ApproveVoid;
let requireBranch: RequireBranch;
let loadScope: LoadScope;
let generateTerminalToken: GenerateTerminalToken;
let hashTerminalToken: HashTerminalToken;
let CounterTerminalRequiredError: CounterTerminalRequiredErrorClass;

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ completeSale } = await import("../../src/server/data/sales"));
  ({ requestVoid, approveVoid } = await import(
    "../../src/server/data/sale-void"
  ));
  ({ requireBranch } = await import("../../src/server/data/scope"));
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ generateTerminalToken, hashTerminalToken, CounterTerminalRequiredError } =
    await import("../../src/server/auth/terminal"));
});

afterAll(async () => {
  if (pool) await pool.end();
});

function emailFor(prefix: string): string {
  return `${prefix}-${randomUUID().replace(/-/g, "")}@example.invalid`;
}

type Fixture = {
  organizationId: string;
  branchId: string;
  userId: string;
  terminalToken: string;
  scope: DataScope;
  access: AuthorizedBranch;
  medicineId: string;
};

async function createFixture(): Promise<Fixture> {
  const organizationId = randomUUID();
  await db.insert(organizations).values({
    id: organizationId,
    name: `counter-org-${randomUUID()}`,
  });

  const branchId = randomUUID();
  const branchName = `counter-branch-${randomUUID()}-A`;
  await db.insert(branches).values({
    id: branchId,
    organizationId,
    name: branchName,
    branchCode: branchCodeFromName(branchName),
    digitalAddress: randomUUID(),
    licenceNumber: randomUUID(),
    licenceExpiresOn: "2030-12-31",
  });

  const roleId = randomUUID();
  await db.insert(roles).values({
    id: roleId,
    organizationId,
    code: `counter-role-${randomUUID()}`,
    name: "Counter role",
  });
  await db.insert(rolePermissions).values([
    { roleId, permission: PERMISSIONS.saleCreate },
    { roleId, permission: PERMISSIONS.saleVoid },
  ]);

  const userId = randomUUID();
  await db.insert(users).values({
    id: userId,
    organizationId,
    email: emailFor("counter-user"),
    fullName: "Counter User",
  });
  await db.insert(userBranchAssignments).values({
    organizationId,
    userId,
    branchId,
    roleId,
  });

  const terminalToken = generateTerminalToken();
  await db.insert(terminals).values({
    organizationId,
    branchId,
    name: `counter-terminal-${randomUUID()}`,
    tokenHash: hashTerminalToken(terminalToken),
  });

  const medicineId = randomUUID();
  await db.insert(medicines).values({
    id: medicineId,
    organizationId,
    name: `counter-medicine-${randomUUID()}`,
    dosageForm: "tablet",
    status: "active",
    classification: "OTC",
    unitPricePesewas: 500,
  });

  const batchId = randomUUID();
  await db.insert(batches).values({
    id: batchId,
    organizationId,
    branchId,
    medicineId,
    batchNumber: `counter-batch-${randomUUID()}`,
    expiryDate: "2030-12-31",
    unitCostPesewas: 300,
    quantityOnHand: 20,
  });
  await db.insert(stockMovements).values({
    organizationId,
    branchId,
    batchId,
    movementType: "receipt",
    quantityDelta: 20,
    referenceId: randomUUID(),
    createdBy: userId,
  });

  const scope = await loadScope(userId, organizationId);
  const access = await requireBranch(scope, branchId, PERMISSIONS.saleCreate);

  return {
    organizationId,
    branchId,
    userId,
    terminalToken,
    scope,
    access,
    medicineId,
  };
}

function saleInput(fixture: Fixture) {
  return {
    idempotencyKey: randomUUID(),
    lines: [{ medicineId: fixture.medicineId, quantity: "1" }],
    paymentMethod: "cash" as const,
    tenderedGhs: "10.00",
  };
}

async function captureError(
  run: () => unknown | Promise<unknown>,
): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("counter terminal gate", () => {
  it("refuses a sale from an unregistered device", async () => {
    const fixture = await createFixture();
    harness.terminalToken = undefined;

    const error = await captureError(() =>
      completeSale(fixture.scope, fixture.access, saleInput(fixture)),
    );

    expect(error).toBeInstanceOf(CounterTerminalRequiredError);
  });

  it("records the same sale from a registered counter", async () => {
    const fixture = await createFixture();
    harness.terminalToken = fixture.terminalToken;

    const result = await completeSale(
      fixture.scope,
      fixture.access,
      saleInput(fixture),
    );

    expect(result.saleId).toBeTypeOf("string");
  });

  it("lets the owner approve a void from an unregistered device", async () => {
    const fixture = await createFixture();
    harness.terminalToken = fixture.terminalToken;
    const sale = await completeSale(
      fixture.scope,
      fixture.access,
      saleInput(fixture),
    );
    const requested = await requestVoid(
      fixture.scope,
      fixture.access,
      sale.saleId,
      "customer changed their mind",
    );
    expect(requested.ok).toBe(true);
    if (!requested.ok) throw new Error(requested.message);
    expect(requested.status).toBe("pending_approval");

    harness.terminalToken = undefined;
    const approved = await approveVoid(
      fixture.scope,
      fixture.access,
      requested.voidId,
    );

    expect(approved.ok).toBe(true);
  });
});
