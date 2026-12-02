import { randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { branches, organizations, terminals } from "../../db/schema";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ path: "tests/.env.test", quiet: true });
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for session terminal tests");
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
if (
  new URL(process.env.DATABASE_URL).pathname.replace(/^\/+/, "") !== "pos_test"
) {
  throw new Error("Refusing to run: DATABASE_URL must point to pos_test.");
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", async () => {
  const real = await import("../../src/lib/env");
  return { env: real.env };
});
vi.mock(
  "@/server/db/client",
  async () => await import("../../src/server/db/client"),
);

type DbClient = typeof import("../../src/server/db/client")["db"];
type RequireActiveTerminalSession =
  typeof import("../../src/server/auth/terminal")["requireActiveTerminalSession"];
type ResolveTerminal =
  typeof import("../../src/server/auth/terminal")["resolveTerminal"];
type GenerateTerminalToken =
  typeof import("../../src/server/auth/terminal")["generateTerminalToken"];
type HashTerminalToken =
  typeof import("../../src/server/auth/terminal")["hashTerminalToken"];
type TerminalSessionRevokedErrorClass =
  typeof import("../../src/server/auth/terminal")["TerminalSessionRevokedError"];

let db: DbClient;
let pool: typeof import("../../src/server/db/client")["pool"];
let requireActiveTerminalSession: RequireActiveTerminalSession;
let resolveTerminal: ResolveTerminal;
let generateTerminalToken: GenerateTerminalToken;
let hashTerminalToken: HashTerminalToken;
let TerminalSessionRevokedError: TerminalSessionRevokedErrorClass;

beforeAll(async () => {
  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({
    requireActiveTerminalSession,
    resolveTerminal,
    generateTerminalToken,
    hashTerminalToken,
    TerminalSessionRevokedError,
  } = await import("../../src/server/auth/terminal"));
});

afterAll(async () => {
  if (pool) await pool.end();
});

async function insertTerminal(revoked: boolean): Promise<{
  id: string;
  token: string;
}> {
  const organizationId = randomUUID();
  await db.insert(organizations).values({
    id: organizationId,
    name: `session-org-${randomUUID()}`,
  });

  const branchId = randomUUID();
  await db.insert(branches).values({
    id: branchId,
    organizationId,
    name: `session-branch-${randomUUID()}-A`,
    branchCode: "A",
    digitalAddress: randomUUID(),
    licenceNumber: randomUUID(),
    licenceExpiresOn: "2030-12-31",
  });

  const id = randomUUID();
  const token = generateTerminalToken();
  await db.insert(terminals).values({
    id,
    organizationId,
    branchId,
    name: `session-terminal-${randomUUID()}`,
    tokenHash: hashTerminalToken(token),
    revokedAt: revoked ? new Date() : null,
  });

  return { id, token };
}

describe("terminal session binding", () => {
  it("allows a session bound to an active terminal", async () => {
    const terminal = await insertTerminal(false);

    await expect(
      requireActiveTerminalSession(terminal.id),
    ).resolves.toBeUndefined();
  });

  it("refuses a session bound to a revoked terminal", async () => {
    const terminal = await insertTerminal(true);

    await expect(
      requireActiveTerminalSession(terminal.id),
    ).rejects.toBeInstanceOf(TerminalSessionRevokedError);
  });

  it("refuses a session bound to a deleted terminal", async () => {
    await expect(
      requireActiveTerminalSession(randomUUID()),
    ).rejects.toBeInstanceOf(TerminalSessionRevokedError);
  });

  it("allows sessions that signed in without a terminal", async () => {
    await expect(requireActiveTerminalSession(null)).resolves.toBeUndefined();
    await expect(
      requireActiveTerminalSession(undefined),
    ).resolves.toBeUndefined();
  });

  it("treats a revoked terminal cookie as unregistered", async () => {
    const terminal = await insertTerminal(true);

    await expect(resolveTerminal(terminal.token)).resolves.toBeNull();
  });
});
