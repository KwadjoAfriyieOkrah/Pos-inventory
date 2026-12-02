import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { z } from "zod";
import {
  auditEvents,
  branches,
  roles,
  staffInvitations,
  userBranchAssignments,
  users,
} from "../db/schema";
import { mailSender } from "../src/server/mail/brevo";

config({ path: resolve(process.cwd(), ".env.local"), quiet: true });

const USAGE =
  'Usage: npm run invite:owner -- --branch-id <uuid> --email <email> --name "<full name>"';

export type InviteOwnerArgs = {
  branchId: string;
  email: string;
  fullName: string;
};

export function parseInviteOwnerArgs(argv: string[]): InviteOwnerArgs {
  const read = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };

  const branchId = z.string().uuid().safeParse(read("--branch-id"));
  const email = z
    .string()
    .trim()
    .toLowerCase()
    .email()
    .max(254)
    .safeParse(read("--email"));
  const fullName = z
    .string()
    .trim()
    .min(1)
    .max(120)
    .safeParse(read("--name"));

  if (!branchId.success || !email.success || !fullName.success) {
    throw new Error(USAGE);
  }

  return {
    branchId: branchId.data,
    email: email.data,
    fullName: fullName.data,
  };
}

function sqlstate(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[0-9A-Z]{5}$/.test(error.code)
  ) {
    return error.code;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    error.cause !== error
  ) {
    return sqlstate(error.cause);
  }

  return "";
}

export async function inviteOwner(
  argv: string[],
): Promise<{ email: string; mode: "invited" | "reinvited" | "password_reset" }> {
  const { branchId, email, fullName } = parseInviteOwnerArgs(argv);

  const databaseUrl = process.env.DATABASE_URL;
  const appUrl = process.env.APP_URL;
  if (!databaseUrl || !appUrl) {
    throw new Error("DATABASE_URL and APP_URL must be set.");
  }

  const mailVariables = [
    "BREVO_API_KEY",
    "BREVO_SENDER_EMAIL",
    "BREVO_SENDER_NAME",
  ];
  const missingMail = mailVariables.filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missingMail.length > 0) {
    throw new Error(
      `Email is not configured. Set ${missingMail.join(", ")}.`,
    );
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
  const invitationUrl = `${appUrl.replace(/\/+$/, "")}/invite/${token}`;
  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool);

  try {
    const [branch] = await db
      .select({
        organizationId: branches.organizationId,
        name: branches.name,
      })
      .from(branches)
      .where(eq(branches.id, branchId))
      .limit(1);

    if (!branch) throw new Error("Branch not found.");

    const [ownerRole] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(
        and(
          eq(roles.organizationId, branch.organizationId),
          eq(roles.code, "owner"),
        ),
      )
      .limit(1);

    if (!ownerRole) {
      throw new Error("The owner role is not configured for this branch.");
    }

    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id, passwordHash: users.passwordHash })
        .from(users)
        .where(
          and(
            eq(users.organizationId, branch.organizationId),
            eq(users.email, email),
          ),
        )
        .limit(1)
        .for("update");

      let userId: string;
      let mode: "invited" | "reinvited" | "password_reset";

      if (!existing) {
        const [user] = await tx
          .insert(users)
          .values({
            organizationId: branch.organizationId,
            email,
            fullName,
            passwordHash: null,
          })
          .returning({ id: users.id });

        if (!user) throw new Error("The owner user could not be created.");
        userId = user.id;
        mode = "invited";
      } else {
        userId = existing.id;
        mode = existing.passwordHash ? "password_reset" : "reinvited";

        await tx
          .update(staffInvitations)
          .set({
            usedAt: sql`greatest(now(), ${staffInvitations.createdAt} + interval '1 millisecond')`,
          })
          .where(
            and(
              eq(staffInvitations.userId, userId),
              eq(staffInvitations.organizationId, branch.organizationId),
              isNull(staffInvitations.usedAt),
              gt(staffInvitations.expiresAt, new Date()),
            ),
          );
      }

      await tx
        .insert(userBranchAssignments)
        .values({
          userId,
          branchId,
          roleId: ownerRole.id,
          organizationId: branch.organizationId,
        })
        .onConflictDoUpdate({
          target: [
            userBranchAssignments.userId,
            userBranchAssignments.branchId,
          ],
          set: { roleId: ownerRole.id },
        });

      await tx.insert(staffInvitations).values({
        organizationId: branch.organizationId,
        branchId,
        userId,
        roleId: ownerRole.id,
        tokenHash,
        expiresAt,
        createdBy: userId,
      });

      await tx.insert(auditEvents).values({
        organizationId: branch.organizationId,
        branchId,
        actorUserId: userId,
        action: "staff.invited",
        entityType: "user",
        entityId: userId,
        payload: { roleCode: "owner", mode, source: "invite:owner" },
      });

      const resetting = mode === "password_reset";
      await mailSender.send({
        to: email,
        subject: resetting
          ? "Reset your Pharmacy POS password"
          : "You're invited to Pharmacy POS",
        text: `${resetting ? "Reset your password" : "Set your password"} using this single-use link. It expires in 72 hours:\n${invitationUrl}`,
        html: `<p>${resetting ? "Reset your password" : "Set your password"} using this single-use link. It expires in 72 hours:</p><p><a href="${invitationUrl}">${resetting ? "Reset password" : "Accept invitation"}</a></p>`,
      });

      return { email, mode };
    });
  } finally {
    await pool.end();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  inviteOwner(process.argv.slice(2))
    .then((result) => {
      console.log(`Owner invitation sent (${result.mode}) to ${result.email}.`);
    })
    .catch((error: unknown) => {
      const state = sqlstate(error);
      console.error(
        state ||
          (error instanceof Error ? error.message : "Owner invitation failed."),
      );
      process.exitCode = 1;
    });
}
