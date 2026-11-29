"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { formatSignedPesewas } from "@/features/sales/format";
import { toPesewas } from "@/lib/money";
import { accraToday } from "@/lib/time";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { recordDailyCashCount } from "@/server/data/daily-cash";
import { ForbiddenError } from "@/server/data/errors";
import { PERMISSIONS } from "@/server/data/permissions";
import { SaleValidationError } from "@/server/data/sales";
import { can, requireBranch } from "@/server/data/scope";

export type CashCountState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: CashCountState = { message: null, tone: null };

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

function formatDifference(pesewas: number): string {
  return pesewas < 0
    ? `-${formatSignedPesewas(Math.abs(pesewas))}`
    : formatSignedPesewas(pesewas);
}

function errorState(error: unknown): CashCountState {
  if (error instanceof ForbiddenError || error instanceof SaleValidationError) {
    return { ...initialState, message: error.message, tone: "error" };
  }
  throw error;
}

export async function recordCashCountAction(
  _previousState: CashCountState,
  formData: FormData,
): Promise<CashCountState> {
  const businessDate = formString(formData, "businessDate");
  if (businessDate !== accraToday()) {
    return {
      ...initialState,
      message: "A cash count can only be recorded for today.",
      tone: "error",
    };
  }

  let countedPesewas: number;
  try {
    countedPesewas = toPesewas(formString(formData, "countedGhs"));
  } catch (error) {
    return {
      ...initialState,
      message: error instanceof Error ? error.message : "Enter a valid amount.",
      tone: "error",
    };
  }

  const scope = await getSignedInScope();
  const branchId = [...scope.branches.keys()].find((id) =>
    can(scope, id, PERMISSIONS.saleCreate),
  );
  if (!branchId) {
    return {
      ...initialState,
      message: "You do not have a branch where sales can be created.",
      tone: "error",
    };
  }

  try {
    const access = await requireBranch(scope, branchId, PERMISSIONS.saleCreate);
    const result = await recordDailyCashCount(scope, access, {
      businessDate,
      countedPesewas,
    });
    revalidatePath("/sales/cash-count");
    return {
      message: `Count saved. Difference: ${formatDifference(result.differencePesewas)}`,
      tone: "success",
    };
  } catch (error) {
    return errorState(error);
  }
}
