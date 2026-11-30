"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { ForbiddenError } from "@/server/data/errors";
import { acknowledgeFlaggedMoneyBack } from "@/server/data/money-back-review";
import { PERMISSIONS } from "@/server/data/permissions";
import { SaleValidationError } from "@/server/data/sales";
import { can, requireBranch } from "@/server/data/scope";

export type AcknowledgeFormState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: AcknowledgeFormState = { message: null, tone: null };

const acknowledgeSchema = z.object({
  moneyBackId: z.string().uuid(),
  note: z.string().trim().min(5).max(200),
});

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

async function getSignedInScope() {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  return loadScope(session.user.id, session.user.organizationId);
}

export async function acknowledgeAction(
  _previousState: AcknowledgeFormState,
  formData: FormData,
): Promise<AcknowledgeFormState> {
  const parsed = acknowledgeSchema.safeParse({
    moneyBackId: formString(formData, "moneyBackId"),
    note: formString(formData, "note"),
  });
  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? "Check the acknowledgement details.",
      tone: "error",
    };
  }

  const scope = await getSignedInScope();
  const branchId = [...scope.branches.keys()].find((id) =>
    can(scope, id, PERMISSIONS.saleRefund),
  );
  if (!branchId) {
    return {
      ...initialState,
      message: "You do not have a branch where refunds can be approved.",
      tone: "error",
    };
  }

  try {
    const access = await requireBranch(scope, branchId, PERMISSIONS.saleRefund);
    await acknowledgeFlaggedMoneyBack(scope, access, parsed.data);
    revalidatePath("/sales/flagged");
    return { message: "Acknowledged. The entry stays on record.", tone: "success" };
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return { ...initialState, message: error.message, tone: "error" };
    }
    if (error instanceof SaleValidationError) {
      return { ...initialState, message: error.message, tone: "error" };
    }
    throw error;
  }
}
