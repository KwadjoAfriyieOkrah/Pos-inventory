"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { ForbiddenError } from "@/server/data/errors";
import { acknowledgeRefund } from "@/server/data/refund-review";
import { PERMISSIONS } from "@/server/data/permissions";
import { SaleValidationError } from "@/server/data/sales";
import { can, requireBranch } from "@/server/data/scope";

export type RefundReviewFormState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: RefundReviewFormState = { message: null, tone: null };
const acknowledgeSchema = z.object({
  refundId: z.string().uuid(),
  branchId: z.string().uuid(),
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

export async function acknowledgeRefundAction(
  _previousState: RefundReviewFormState,
  formData: FormData,
): Promise<RefundReviewFormState> {
  const parsed = acknowledgeSchema.safeParse({
    refundId: formString(formData, "refundId"),
    branchId: formString(formData, "branchId"),
    note: formString(formData, "note"),
  });
  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? "Check the acknowledgement details.",
      tone: "error",
    };
  }

  const scope = await getSignedInScope();
  const branchId = [...scope.branches.keys()].find(
    (id) =>
      id === parsed.data.branchId && can(scope, id, PERMISSIONS.saleRefund),
  );
  if (!branchId) {
    return {
      ...initialState,
      message: "You cannot review refunds for this branch.",
      tone: "error",
    };
  }

  try {
    const access = await requireBranch(
      scope,
      branchId,
      PERMISSIONS.saleRefund,
    );
    await acknowledgeRefund(scope, access, {
      refundId: parsed.data.refundId,
      note: parsed.data.note,
    });
    revalidatePath("/sales/refunds");
    return { message: "Refund acknowledged.", tone: "success" };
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
