import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { staffInvitations, users } from "../../../db/schema";
import { db } from "@/server/db/client";
import { hashPassword } from "./password";

export type StaffInvitationLookup =
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "used" }
  | { status: "valid"; email: string; fullName: string };

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function getStaffInvitation(
  token: string,
): Promise<StaffInvitationLookup> {
  const [row] = await db
    .select({
      email: users.email,
      fullName: users.fullName,
      expiresAt: staffInvitations.expiresAt,
      usedAt: staffInvitations.usedAt,
    })
    .from(staffInvitations)
    .innerJoin(
      users,
      and(
        eq(users.id, staffInvitations.userId),
        eq(users.organizationId, staffInvitations.organizationId),
      ),
    )
    .where(eq(staffInvitations.tokenHash, hashInvitationToken(token)))
    .limit(1);

  if (!row) return { status: "not_found" };
  if (row.usedAt) return { status: "used" };
  if (row.expiresAt <= new Date()) return { status: "expired" };

  return { status: "valid", email: row.email, fullName: row.fullName };
}

export type AcceptStaffInvitationResult =
  | { ok: true }
  | { ok: false; status: "not_found" | "expired" | "used"; message: string };

function invitationFailure(
  status: "not_found" | "expired" | "used",
): AcceptStaffInvitationResult {
  const messages = {
    not_found: "This invitation link is invalid.",
    expired:
      "This invitation has expired. Ask the owner to send another invitation.",
    used: "This invitation has already been used.",
  } satisfies Record<"not_found" | "expired" | "used", string>;

  return { ok: false, status, message: messages[status] };
}

export async function acceptStaffInvitation(
  token: string,
  password: string,
): Promise<AcceptStaffInvitationResult> {
  if (password.length < 10) {
    throw new Error("Password must be at least 10 characters.");
  }
  if (password.length > 128) {
    throw new Error("Password must be 128 characters or fewer.");
  }

  const tokenHash = hashInvitationToken(token);

  return db.transaction(async (tx) => {
    const [invitation] = await tx
      .select({
        id: staffInvitations.id,
        organizationId: staffInvitations.organizationId,
        userId: staffInvitations.userId,
        expiresAt: staffInvitations.expiresAt,
        usedAt: staffInvitations.usedAt,
        createdAt: staffInvitations.createdAt,
      })
      .from(staffInvitations)
      .where(eq(staffInvitations.tokenHash, tokenHash))
      .limit(1)
      .for("update");

    if (!invitation) return invitationFailure("not_found");
    if (invitation.usedAt) return invitationFailure("used");
    const now = new Date();
    if (invitation.expiresAt <= now) return invitationFailure("expired");
    const acceptedAt = new Date(
      Math.max(now.getTime(), invitation.createdAt.getTime() + 1),
    );

    const passwordHash = await hashPassword(password);
    const [updatedUser] = await tx
      .update(users)
      .set({ passwordHash })
      .where(
        and(
          eq(users.id, invitation.userId),
          eq(users.organizationId, invitation.organizationId),
        ),
      )
      .returning({ id: users.id });

    if (!updatedUser) return invitationFailure("not_found");

    const [usedInvitation] = await tx
      .update(staffInvitations)
      .set({ usedAt: acceptedAt })
      .where(
        and(
          eq(staffInvitations.id, invitation.id),
          isNull(staffInvitations.usedAt),
        ),
      )
      .returning({ id: staffInvitations.id });

    if (!usedInvitation) {
      throw new Error("Invitation could not be marked as used.");
    }

    return { ok: true };
  });
}
