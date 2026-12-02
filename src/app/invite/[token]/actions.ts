"use server";

import { z } from "zod";
import { acceptStaffInvitation } from "@/server/auth/staff-invitations";

export type AcceptInvitationActionState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: AcceptInvitationActionState = {
  message: null,
  tone: null,
};
const acceptSchema = z.object({
  token: z.string().min(1).max(200),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128, "Password must be 128 characters or fewer."),
  confirmPassword: z.string(),
});

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function acceptInvitationAction(
  _previousState: AcceptInvitationActionState,
  formData: FormData,
): Promise<AcceptInvitationActionState> {
  const parsed = acceptSchema.safeParse({
    token: formString(formData, "token"),
    password: formString(formData, "password"),
    confirmPassword: formString(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    return {
      ...initialState,
      message: parsed.error.issues[0]?.message ?? "Check the password details.",
      tone: "error",
    };
  }

  if (parsed.data.password !== parsed.data.confirmPassword) {
    return {
      ...initialState,
      message: "The passwords do not match.",
      tone: "error",
    };
  }

  const result = await acceptStaffInvitation(
    parsed.data.token,
    parsed.data.password,
  );
  if (!result.ok) {
    return { ...initialState, message: result.message, tone: "error" };
  }

  return {
    message: "Password set. You can now sign in.",
    tone: "success",
  };
}
