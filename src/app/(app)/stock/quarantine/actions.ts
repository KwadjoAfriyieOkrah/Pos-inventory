"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { ForbiddenError } from "@/server/data/errors";
import { PERMISSIONS } from "@/server/data/permissions";
import {
  destroyQuarantine,
  releaseQuarantine,
} from "@/server/data/stock-quarantine";
import { can, requireBranch } from "@/server/data/scope";

export type QuarantineActionState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: QuarantineActionState = { message: null, tone: null };
const actionSchema = z.object({
  quarantineId: z.string().uuid(),
  branchId: z.string().uuid(),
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

function parseAction(formData: FormData) {
  return actionSchema.safeParse({
    quarantineId: formString(formData, "quarantineId"),
    branchId: formString(formData, "branchId"),
  });
}

export async function releaseAction(
  formData: FormData,
): Promise<QuarantineActionState> {
  const parsed = parseAction(formData);
  if (!parsed.success) {
    return {
      ...initialState,
      message: "Invalid returned stock request.",
      tone: "error",
    };
  }

  const scope = await getSignedInScope();
  const branchId = [...scope.branches.keys()].find(
    (id) =>
      id === parsed.data.branchId && can(scope, id, PERMISSIONS.saleRefund),
  );
  if (!branchId) {
    revalidatePath("/stock/quarantine");
    return {
      ...initialState,
      message: "You cannot release returned stock for this branch.",
      tone: "error",
    };
  }

  try {
    const access = await requireBranch(
      scope,
      branchId,
      PERMISSIONS.saleRefund,
    );
    const result = await releaseQuarantine(
      scope,
      access,
      parsed.data.quarantineId,
    );
    revalidatePath("/stock/quarantine");
    return result.ok
      ? { message: "Returned stock released.", tone: "success" }
      : { message: result.message, tone: "error" };
  } catch (error) {
    if (error instanceof ForbiddenError) {
      revalidatePath("/stock/quarantine");
      return {
        ...initialState,
        message: "You cannot release returned stock for this branch.",
        tone: "error",
      };
    }
    throw error;
  }
}

export async function destroyAction(
  formData: FormData,
): Promise<QuarantineActionState> {
  const parsed = parseAction(formData);
  if (!parsed.success) {
    return {
      ...initialState,
      message: "Invalid returned stock request.",
      tone: "error",
    };
  }

  const scope = await getSignedInScope();
  const branchId = [...scope.branches.keys()].find(
    (id) =>
      id === parsed.data.branchId && can(scope, id, PERMISSIONS.saleRefund),
  );
  if (!branchId) {
    revalidatePath("/stock/quarantine");
    return {
      ...initialState,
      message: "You cannot destroy returned stock for this branch.",
      tone: "error",
    };
  }

  try {
    const access = await requireBranch(
      scope,
      branchId,
      PERMISSIONS.saleRefund,
    );
    const result = await destroyQuarantine(
      scope,
      access,
      parsed.data.quarantineId,
    );
    revalidatePath("/stock/quarantine");
    return result.ok
      ? { message: "Expired units destroyed.", tone: "success" }
      : { message: result.message, tone: "error" };
  } catch (error) {
    if (error instanceof ForbiddenError) {
      revalidatePath("/stock/quarantine");
      return {
        ...initialState,
        message: "You cannot destroy returned stock for this branch.",
        tone: "error",
      };
    }
    throw error;
  }
}
