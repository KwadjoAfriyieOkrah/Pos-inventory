import { randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  branches,
  organizations,
  rolePermissions,
  roles,
  userBranchAssignments,
  users,
} from "../../db/schema";
import { branchCodeFromName } from "../../src/lib/sale-number";
import { PERMISSIONS } from "../../src/server/data/permissions";

loadDotenv({ path: ".env.local", quiet: true });

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", async () => {
  const real = await import("../../src/lib/env");
  return { env: real.env };
});
vi.mock("@/server/db/client", async () => await import("../../src/server/db/client"));

type DbClient = typeof import("../../src/server/db/client")["db"];
type Pool = typeof import("../../src/server/db/client")["pool"];
type IsBranchOwner = typeof import("../../src/server/data/dashboard")["isBranchOwner"];
type LoadScope = typeof import("../../src/server/auth/scope")["loadScope"];
type RequireBranch = typeof import("../../src/server/data/scope")["requireBranch"];

let db: DbClient;
let pool: Pool;
let isBranchOwner: IsBranchOwner;
let loadScope: LoadScope;
let requireBranch: RequireBranch;
let branchCodeSequence = 0;

interface Fixture {
  organizationId: string;
  branchId: string;
  ownerId: string;
  cashierId: string;
}

async function createRole(
  organizationId: string,
  code: string,
): Promise<string> {
  const [role] = await db
    .insert(roles)
    .values({
      organizationId,
      code,
      name: `${code} role`,
    })
    .returning();

  await db.insert(rolePermissions).values({
    roleId: role.id,
    permission: PERMISSIONS.reportViewBranch,
  });
  return role.id;
}

async function createUser(
  organizationId: string,
  label: string,
): Promise<string> {
  const [user] = await db
    .insert(users)
    .values({
      organizationId,
      email: `dashboard-heading-${label}-${randomUUID()}@example.com`,
      fullName: `Dashboard heading ${label}`,
    })
    .returning();
  return user.id;
}

async function createFixture(): Promise<Fixture> {
  const [organization] = await db
    .insert(organizations)
    .values({ name: `dashboard-heading-org-${randomUUID()}` })
    .returning();
  const branchName = `dashboard-heading-branch-${randomUUID()}-${String.fromCharCode(65 + (branchCodeSequence++ % 26))}`;
  const [branch] = await db
    .insert(branches)
    .values({
      organizationId: organization.id,
      name: branchName,
      branchCode: branchCodeFromName(branchName),
      digitalAddress: `addr-${randomUUID()}`,
      licenceNumber: randomUUID(),
      licenceExpiresOn: "2030-12-31",
    })
    .returning();

  const ownerRoleId = await createRole(organization.id, "owner");
  const cashierRoleId = await createRole(organization.id, "cashier");
  const ownerId = await createUser(organization.id, "owner");
  const cashierId = await createUser(organization.id, "cashier");

  await db.insert(userBranchAssignments).values([
    {
      organizationId: organization.id,
      userId: ownerId,
      branchId: branch.id,
      roleId: ownerRoleId,
    },
    {
      organizationId: organization.id,
      userId: cashierId,
      branchId: branch.id,
      roleId: cashierRoleId,
    },
  ]);

  return {
    organizationId: organization.id,
    branchId: branch.id,
    ownerId,
    cashierId,
  };
}

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ isBranchOwner } = await import("../../src/server/data/dashboard"));
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ requireBranch } = await import("../../src/server/data/scope"));
});

afterAll(async () => {
  if (pool) await pool.end();
});

describe("dashboard owner heading", () => {
  it("identifies an owner but not a cashier for the branch", async () => {
    const fixture = await createFixture();
    const ownerScope = await loadScope(fixture.ownerId, fixture.organizationId);
    const cashierScope = await loadScope(
      fixture.cashierId,
      fixture.organizationId,
    );
    const ownerAccess = await requireBranch(
      ownerScope,
      fixture.branchId,
      PERMISSIONS.reportViewBranch,
    );
    const cashierAccess = await requireBranch(
      cashierScope,
      fixture.branchId,
      PERMISSIONS.reportViewBranch,
    );

    await expect(isBranchOwner(ownerScope, ownerAccess)).resolves.toBe(true);
    await expect(isBranchOwner(cashierScope, cashierAccess)).resolves.toBe(
      false,
    );
  });
});
