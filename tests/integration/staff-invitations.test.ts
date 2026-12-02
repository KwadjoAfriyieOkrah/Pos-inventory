import { randomUUID, createHash } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { and, eq, inArray } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  auditEvents,
  branches,
  loginFailures,
  organizations,
  rolePermissions,
  roles,
  staffInvitations,
  terminals,
  userBranchAssignments,
  users,
} from "../../db/schema";
import { branchCodeFromName } from "../../src/lib/sale-number";
import { PERMISSIONS } from "../../src/server/data/permissions";
import { hashKey } from "../../src/server/auth/rate-limit";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ path: "tests/.env.test", quiet: true });
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for staff invitation tests");
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
if (new URL(process.env.DATABASE_URL).pathname.replace(/^\/+/, "") !== "pos_test") {
  throw new Error("Refusing to run: DATABASE_URL must point to pos_test.");
}

const harness = vi.hoisted(() => ({
  terminalToken: undefined as string | undefined,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "pos_terminal" && harness.terminalToken
        ? { name, value: harness.terminalToken }
        : undefined,
  }),
}));
vi.mock("@/lib/env", async () => {
  const real = await import("../../src/lib/env");
  return { env: real.env };
});
vi.mock("@/server/db/client", async () => await import("../../src/server/db/client"));

type DbClient = typeof import("../../src/server/db/client")["db"];
type DataScope = import("../../src/server/data/scope").DataScope;
type AuthorizedBranch = import("../../src/server/data/scope").AuthorizedBranch;
type Login = typeof import("../../src/server/auth/login")["login"];
type InviteStaff = typeof import("../../src/server/data/staff-invitations")["inviteStaff"];
type GetStaffInvitation =
  typeof import("../../src/server/auth/staff-invitations")["getStaffInvitation"];
type AcceptStaffInvitation =
  typeof import("../../src/server/auth/staff-invitations")["acceptStaffInvitation"];
type RequireBranch = typeof import("../../src/server/data/scope")["requireBranch"];
type LoadScope = typeof import("../../src/server/auth/scope")["loadScope"];
type GenerateTerminalToken =
  typeof import("../../src/server/auth/terminal")["generateTerminalToken"];
type HashTerminalToken =
  typeof import("../../src/server/auth/terminal")["hashTerminalToken"];

type Context = {
  organizationId: string;
  branchId: string;
  ownerUserId: string;
  terminalId: string;
  terminalToken: string;
  scope: DataScope;
  access: AuthorizedBranch;
  emails: Set<string>;
};

const TEST_PASSWORD = "correct horse battery staple";
const createdContexts: Context[] = [];
let branchCodeSequence = 0;

let db: DbClient;
let pool: typeof import("../../src/server/db/client")["pool"];
let authPool: typeof import("../../src/server/auth/login-db")["authPool"];
let inviteStaff: InviteStaff;
let getStaffInvitation: GetStaffInvitation;
let acceptStaffInvitation: AcceptStaffInvitation;
let login: Login;
let requireBranch: RequireBranch;
let loadScope: LoadScope;
let generateTerminalToken: GenerateTerminalToken;
let hashTerminalToken: HashTerminalToken;
let fakeMailSender: typeof import("../../src/server/mail/brevo")["fakeMailSender"];
let mailSender: typeof import("../../src/server/mail/brevo")["mailSender"];

function emailFor(prefix: string): string {
  return `${prefix}-${randomUUID().replace(/-/g, "")}@example.invalid`;
}

async function createContext(): Promise<Context> {
  const organizationId = randomUUID();
  const branchId = randomUUID();
  const ownerUserId = randomUUID();
  const ownerRoleId = randomUUID();
  const cashierRoleId = randomUUID();
  const terminalId = randomUUID();
  const terminalToken = generateTerminalToken();
  const ownerEmail = emailFor("invitation-owner");
  const branchName = `invitation-branch-${randomUUID()}-${String.fromCharCode(65 + (branchCodeSequence++ % 26))}`;

  await db.insert(organizations).values({
    id: organizationId,
    name: `Invitation Organization ${randomUUID()}`,
  });
  await db.insert(branches).values({
    id: branchId,
    organizationId,
    name: branchName,
    branchCode: branchCodeFromName(branchName),
    digitalAddress: randomUUID(),
    licenceNumber: randomUUID(),
    licenceExpiresOn: "2030-01-01",
  });
  await db.insert(roles).values([
    {
      id: ownerRoleId,
      organizationId,
      code: "owner",
      name: "Owner",
    },
    {
      id: cashierRoleId,
      organizationId,
      code: "cashier",
      name: "Cashier",
    },
  ]);
  await db.insert(rolePermissions).values({
    roleId: ownerRoleId,
    permission: PERMISSIONS.userManage,
  });
  await db.insert(users).values({
    id: ownerUserId,
    organizationId,
    email: ownerEmail,
    fullName: "Invitation Test Owner",
    passwordHash: null,
  });
  await db.insert(userBranchAssignments).values({
    userId: ownerUserId,
    branchId,
    roleId: ownerRoleId,
    organizationId,
  });
  await db.insert(terminals).values({
    id: terminalId,
    organizationId,
    branchId,
    name: `Invitation Test Terminal ${randomUUID()}`,
    tokenHash: hashTerminalToken(terminalToken),
  });

  const scope = await loadScope(ownerUserId, organizationId);
  const access = await requireBranch(
    scope,
    branchId,
    PERMISSIONS.userManage,
  );
  const context = {
    organizationId,
    branchId,
    ownerUserId,
    terminalId,
    terminalToken,
    scope,
    access,
    emails: new Set([ownerEmail]),
  };
  createdContexts.push(context);
  return context;
}

function tokenFromMessage(text: string): string {
  const token = text.match(/\/invite\/([A-Za-z0-9_-]+)/)?.[1];
  if (!token) throw new Error("Invitation email did not contain its link.");
  return token;
}

async function sendInvitation(
  context: Context,
  email = emailFor("invited-staff"),
): Promise<{ email: string; token: string; tokenHash: string }> {
  context.emails.add(email.trim().toLowerCase());
  const result = await inviteStaff(context.scope, context.access, {
    email,
    fullName: "Invited Staff Member",
    roleCode: "cashier",
  });
  expect(result.ok).toBe(true);

  const message = fakeMailSender.messages[fakeMailSender.messages.length - 1];
  if (!message) throw new Error("Fake sender did not record the invitation.");
  const token = tokenFromMessage(message.text);
  return {
    email: email.trim().toLowerCase(),
    token,
    tokenHash: createHash("sha256").update(token).digest("hex"),
  };
}

async function cleanUp(): Promise<void> {
  if (createdContexts.length === 0) return;

  const terminalIds = createdContexts.map((context) => context.terminalId);
  const emailHashes = [
    ...new Set(
      createdContexts.flatMap((context) =>
        [...context.emails].map((email) => hashKey(email)),
      ),
    ),
  ];
  const terminalHashes = terminalIds.map((id) => hashKey(id));

  await db
    .delete(loginFailures)
    .where(
      inArray(loginFailures.keyHash, [...emailHashes, ...terminalHashes]),
    );

  createdContexts.length = 0;
}

beforeAll(async () => {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Staff invitation tests require NODE_ENV=test.");
  }

  const client = await import("../../src/server/db/client");
  db = client.db;
  pool = client.pool;
  ({ authPool } = await import("../../src/server/auth/login-db"));
  ({ inviteStaff } = await import("../../src/server/data/staff-invitations"));
  ({ getStaffInvitation, acceptStaffInvitation } = await import(
    "../../src/server/auth/staff-invitations"
  ));
  ({ login } = await import("../../src/server/auth/login"));
  ({ requireBranch } = await import("../../src/server/data/scope"));
  ({ loadScope } = await import("../../src/server/auth/scope"));
  ({ generateTerminalToken, hashTerminalToken } = await import(
    "../../src/server/auth/terminal"
  ));
  ({ fakeMailSender, mailSender } = await import("../../src/server/mail/brevo"));

  if (mailSender !== fakeMailSender) {
    throw new Error("Refusing invitation tests without the fake mail sender.");
  }
});

beforeEach(() => {
  harness.terminalToken = undefined;
  fakeMailSender.clear();
});

afterEach(async () => {
  harness.terminalToken = undefined;
  fakeMailSender.clear();
  await cleanUp();
});

afterAll(async () => {
  if (pool) await pool.end();
  if (authPool) await authPool.end();
});

describe("staff invitations", () => {
  it("creates the user, assignment, hashed invitation, and fake email link", async () => {
    const context = await createContext();
    const requestedEmail = `  ${emailFor("new-staff").toUpperCase()}  `;
    const email = requestedEmail.trim().toLowerCase();
    context.emails.add(email);

    expect(mailSender).toBe(fakeMailSender);
    const result = await inviteStaff(context.scope, context.access, {
      email: requestedEmail,
      fullName: "Invited Staff Member",
      roleCode: "cashier",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);

    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.organizationId, context.organizationId),
          eq(users.email, email),
        ),
      )
      .limit(1);
    expect(user).toBeDefined();
    expect(user?.passwordHash).toBeNull();

    const assignments = await db
      .select()
      .from(userBranchAssignments)
      .where(eq(userBranchAssignments.userId, result.userId));
    expect(assignments).toHaveLength(1);
    expect(assignments[0]?.branchId).toBe(context.branchId);
    const assignedRole = await db
      .select({ code: roles.code })
      .from(roles)
      .where(eq(roles.id, assignments[0]!.roleId))
      .limit(1);
    expect(assignedRole[0]?.code).toBe("cashier");
    const [invitation] = await db
      .select()
      .from(staffInvitations)
      .where(eq(staffInvitations.id, result.invitationId))
      .limit(1);
    expect(invitation).toBeDefined();

    const message = fakeMailSender.messages[0];
    expect(message).toBeDefined();
    const token = tokenFromMessage(message!.text);
    expect(message!.to).toBe(email);
    expect(message!.text).toContain(`/invite/${token}`);
    expect(message!.html).toContain(`/invite/${token}`);
    expect(message!.text).not.toContain("password:");
    expect(invitation?.tokenHash).toBe(
      createHash("sha256").update(token).digest("hex"),
    );
    expect(invitation?.tokenHash).not.toBe(token);
    expect(invitation?.tokenHash).toHaveLength(64);

    const events = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "staff.invited"),
          eq(auditEvents.entityId, result.userId),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it("re-invites a pending user and invalidates the earlier link", async () => {
    const context = await createContext();
    const email = emailFor("pending-again");
    const first = await sendInvitation(context, email);

    const second = await inviteStaff(context.scope, context.access, {
      email,
      fullName: "Invited Staff Member",
      roleCode: "cashier",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(second.message);
    expect(second.mode).toBe("reinvited");
    expect(second.userId).not.toBeUndefined();

    const secondMessage =
      fakeMailSender.messages[fakeMailSender.messages.length - 1];
    if (!secondMessage) throw new Error("No second email was sent.");
    expect(secondMessage.text).not.toContain(first.token);
    const secondToken = tokenFromMessage(secondMessage.text);
    expect(secondToken).not.toBe(first.token);

    expect(await getStaffInvitation(first.token)).toEqual({
      status: "used",
    });
    expect(await getStaffInvitation(secondToken)).toEqual({
      status: "valid",
      email,
      fullName: "Invited Staff Member",
    });

    const assignments = await db
      .select()
      .from(userBranchAssignments)
      .where(eq(userBranchAssignments.userId, second.userId));
    expect(assignments).toHaveLength(1);

    expect(
      await acceptStaffInvitation(secondToken, TEST_PASSWORD),
    ).toEqual({ ok: true });
  });

  it("re-invites an active user to reset their password without changing their role", async () => {
    const context = await createContext();
    const invitation = await sendInvitation(context);
    expect(
      await acceptStaffInvitation(invitation.token, TEST_PASSWORD),
    ).toEqual({ ok: true });

    const [acceptedUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.organizationId, context.organizationId),
          eq(users.email, invitation.email),
        ),
      )
      .limit(1);
    if (!acceptedUser) throw new Error("Accepted user was not found.");
    const [beforeAssignment] = await db
      .select({ roleId: userBranchAssignments.roleId })
      .from(userBranchAssignments)
      .where(eq(userBranchAssignments.userId, acceptedUser.id))
      .limit(1);
    if (!beforeAssignment) throw new Error("Assignment was not found.");

    const reset = await inviteStaff(context.scope, context.access, {
      email: invitation.email,
      fullName: "Invited Staff Member",
      roleCode: "owner",
    });
    expect(reset.ok).toBe(true);
    if (!reset.ok) throw new Error(reset.message);
    expect(reset.mode).toBe("password_reset");

    const resetMessage =
      fakeMailSender.messages[fakeMailSender.messages.length - 1];
    if (!resetMessage) throw new Error("No reset email was sent.");
    expect(resetMessage.subject).toBe("Reset your Pharmacy POS password");
    const resetToken = tokenFromMessage(resetMessage.text);

    expect(await getStaffInvitation(invitation.token)).toEqual({
      status: "used",
    });

    const [afterAssignment] = await db
      .select({ roleId: userBranchAssignments.roleId })
      .from(userBranchAssignments)
      .where(eq(userBranchAssignments.userId, acceptedUser.id))
      .limit(1);
    expect(afterAssignment?.roleId).toBe(beforeAssignment.roleId);

    const newPassword = "a brand new password";
    expect(await acceptStaffInvitation(resetToken, newPassword)).toEqual({
      ok: true,
    });

    const signedIn = await login({
      email: invitation.email,
      password: newPassword,
    });
    expect(signedIn.ok).toBe(true);

    const oldPassword = await login({
      email: invitation.email,
      password: TEST_PASSWORD,
    });
    expect(oldPassword.ok).toBe(false);
  });

  it("accepts a valid link and signs in through the existing login function", async () => {
    const context = await createContext();
    const invitation = await sendInvitation(context);

    const accepted = await acceptStaffInvitation(
      invitation.token,
      TEST_PASSWORD,
    );
    expect(accepted).toEqual({ ok: true });
    expect(await getStaffInvitation(invitation.token)).toEqual({
      status: "used",
    });

    harness.terminalToken = context.terminalToken;
    const signedIn = await login({
      email: invitation.email,
      password: TEST_PASSWORD,
    });
    expect(signedIn.ok).toBe(true);
    if (signedIn.ok) {
      expect(signedIn.user.email).toBe(invitation.email);
    }
  });

  it("refuses to sign in a user whose password hash is null", async () => {
    const context = await createContext();
    const [owner] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, context.ownerUserId))
      .limit(1);
    if (!owner) throw new Error("Owner was not created.");

    harness.terminalToken = context.terminalToken;
    const result = await login({
      email: owner.email,
      password: TEST_PASSWORD,
    });

    expect(result).toEqual({
      ok: false,
      reason: "bad_credentials",
      message: "Email or password is incorrect",
    });
  });

  it("refuses an expired invitation", async () => {
    const context = await createContext();
    const invitation = await sendInvitation(context);

    await db
      .update(staffInvitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(staffInvitations.tokenHash, invitation.tokenHash));

    expect(await getStaffInvitation(invitation.token)).toEqual({
      status: "expired",
    });
    const result = await acceptStaffInvitation(
      invitation.token,
      TEST_PASSWORD,
    );
    expect(result).toMatchObject({
      ok: false,
      status: "expired",
      message:
        "This invitation has expired. Ask the owner to send another invitation.",
    });
  });

  it("refuses a previously used invitation", async () => {
    const context = await createContext();
    const invitation = await sendInvitation(context);

    expect(
      await acceptStaffInvitation(invitation.token, TEST_PASSWORD),
    ).toEqual({ ok: true });
    expect(await getStaffInvitation(invitation.token)).toEqual({
      status: "used",
    });
    expect(
      await acceptStaffInvitation(invitation.token, TEST_PASSWORD),
    ).toMatchObject({
      ok: false,
      status: "used",
      message: "This invitation has already been used.",
    });
  });

  it("allows only one of two parallel acceptances of the same link", async () => {
    const context = await createContext();
    const invitation = await sendInvitation(context);

    const results = await Promise.all([
      acceptStaffInvitation(invitation.token, TEST_PASSWORD),
      acceptStaffInvitation(invitation.token, "another valid password"),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      {
        ok: false,
        status: "used",
        message: "This invitation has already been used.",
      },
    ]);
  });

  it("reports an unknown link without creating an invitation", async () => {
    const token = randomUUID();

    expect(await getStaffInvitation(token)).toEqual({ status: "not_found" });
    expect(await acceptStaffInvitation(token, TEST_PASSWORD)).toMatchObject({
      ok: false,
      status: "not_found",
      message: "This invitation link is invalid.",
    });
    expect(fakeMailSender.messages).toHaveLength(0);
  });
});
