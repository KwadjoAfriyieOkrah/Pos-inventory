import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  auditEvents,
  roles,
  staffInvitations,
  userBranchAssignments,
  users,
} from "../../../db/schema";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import { PERMISSIONS } from "./permissions";
import {
  requireBranch,
  type AuthorizedBranch,
  type DataScope,
} from "./scope";
import { mailSender } from "../mail/brevo";

const inviteInputSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Enter a valid email address.")
    .max(254, "Email must be 254 characters or fewer.")
    .transform((email) => email.toLowerCase()),
  fullName: z
    .string()
    .trim()
    .min(1, "Enter the staff member's full name.")
    .max(120, "Name must be 120 characters or fewer."),
  roleCode: z.enum(["cashier", "owner"], {
    error: "Choose a valid staff role.",
  }),
});

export type InvitationMode = "invited" | "reinvited" | "password_reset";

export type InviteStaffResult =
  | {
      ok: true;
      userId: string;
      invitationId: string;
      mode: InvitationMode;
    }
  | { ok: false; message: string };

export async function inviteStaff(
  scope: DataScope,
  access: AuthorizedBranch,
  input: { email: string; fullName: string; roleCode: string },
): Promise<InviteStaffResult> {
  access = await requireBranch(scope, access.branchId, PERMISSIONS.userManage);

  const parsed = inviteInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      message:
        parsed.error.issues[0]?.message ?? "Check the invitation details.",
    };
  }

  const { email, fullName, roleCode } = parsed.data;
  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(
        eq(roles.organizationId, access.organizationId),
        eq(roles.code, roleCode),
      ),
    )
    .limit(1);

  if (!role) {
    return { ok: false, message: "The selected staff role is unavailable." };
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
  const invitationUrl = `${env.APP_URL.replace(/\/+$/, "")}/invite/${token}`;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(
        and(
          eq(users.organizationId, access.organizationId),
          eq(users.email, email),
        ),
      )
      .limit(1)
      .for("update");

    let userId: string;
    let mode: InvitationMode;

    if (!existing) {
      const [user] = await tx
        .insert(users)
        .values({
          organizationId: access.organizationId,
          email,
          fullName,
          passwordHash: null,
        })
        .onConflictDoNothing({
          target: [users.organizationId, users.email],
        })
        .returning({ id: users.id });

      if (!user) {
        return {
          ok: false,
          message: "A user with this email already exists.",
        };
      }

      userId = user.id;
      mode = "invited";

      await tx.insert(userBranchAssignments).values({
        userId,
        branchId: access.branchId,
        roleId: role.id,
        organizationId: access.organizationId,
      });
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
            eq(staffInvitations.organizationId, access.organizationId),
            isNull(staffInvitations.usedAt),
            gt(staffInvitations.expiresAt, new Date()),
          ),
        );

      if (!existing.passwordHash) {
        await tx
          .insert(userBranchAssignments)
          .values({
            userId,
            branchId: access.branchId,
            roleId: role.id,
            organizationId: access.organizationId,
          })
          .onConflictDoUpdate({
            target: [
              userBranchAssignments.userId,
              userBranchAssignments.branchId,
            ],
            set: { roleId: role.id },
          });
      }
    }

    const [invitation] = await tx
      .insert(staffInvitations)
      .values({
        organizationId: access.organizationId,
        branchId: access.branchId,
        userId,
        roleId: role.id,
        tokenHash,
        expiresAt,
        createdBy: scope.userId,
      })
      .returning({ id: staffInvitations.id });

    await tx.insert(auditEvents).values({
      organizationId: access.organizationId,
      branchId: access.branchId,
      actorUserId: scope.userId,
      action: "staff.invited",
      entityType: "user",
      entityId: userId,
      payload: { roleCode, mode },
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

    return { ok: true, userId, invitationId: invitation.id, mode };
  });
}
