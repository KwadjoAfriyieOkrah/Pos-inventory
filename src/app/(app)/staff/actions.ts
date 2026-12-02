"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  BrevoConfigurationError,
  BrevoDeliveryError,
} from "@/server/mail/brevo";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { ForbiddenError } from "@/server/data/errors";
import { inviteStaff } from "@/server/data/staff-invitations";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

export type InviteStaffActionState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: InviteStaffActionState = { message: null, tone: null };
const inviteSchema = z.object({
  branchId: z.string().uuid(),
  email: z.string(),
  fullName: z.string(),
  roleCode: z.enum(["cashier", "owner"]),
});

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function inviteStaffAction(
  _previousState: InviteStaffActionState,
  formData: FormData,
): Promise<InviteStaffActionState> {
  const parsed = inviteSchema.safeParse({
    branchId: formString(formData, "branchId"),
    email: formString(formData, "email"),
    fullName: formString(formData, "fullName"),
    roleCode: formString(formData, "roleCode"),
  });
  if (!parsed.success) {
    return {
      ...initialState,
      message: parsed.error.issues[0]?.message ?? "Check the invitation details.",
      tone: "error",
    };
  }

  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const scope = await loadScope(
    session.user.id,
    session.user.organizationId,
  );
  const branchId = [...scope.branches.keys()].find(
    (id) =>
      id === parsed.data.branchId && can(scope, id, PERMISSIONS.userManage),
  );
  if (!branchId) {
    return {
      ...initialState,
      message: "You cannot invite staff for this branch.",
      tone: "error",
    };
  }

  try {
    const access = await requireBranch(
      scope,
      branchId,
      PERMISSIONS.userManage,
    );
    const result = await inviteStaff(scope, access, {
      email: parsed.data.email,
      fullName: parsed.data.fullName,
      roleCode: parsed.data.roleCode,
    });

    if (!result.ok) {
      return { ...initialState, message: result.message, tone: "error" };
    }

    revalidatePath("/staff");
    const message =
      result.mode === "password_reset"
        ? "Password reset link sent."
        : result.mode === "reinvited"
          ? "A new invitation was sent. The earlier link no longer works."
          : "Staff invitation sent.";
    return { message, tone: "success" };
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return {
        ...initialState,
        message: "You cannot invite staff for this branch.",
        tone: "error",
      };
    }
    if (
      error instanceof BrevoConfigurationError ||
      error instanceof BrevoDeliveryError
    ) {
      return { ...initialState, message: error.message, tone: "error" };
    }
    throw error;
  }
}
