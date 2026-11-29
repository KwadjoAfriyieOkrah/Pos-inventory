"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { ForbiddenError } from "@/server/data/errors";
import { toPesewas } from "@/lib/money";
import {
  recordCashMoneyBack,
  recordMomoMoneyBack,
  type MoneyBackResult,
} from "@/server/data/money-backs";
import { PERMISSIONS } from "@/server/data/permissions";
import { SaleValidationError } from "@/server/data/sales";
import { can, requireBranch } from "@/server/data/scope";

export type MoneyBackFormState = {
  message: string | null;
  tone: "success" | "error" | null;
};

const initialState: MoneyBackFormState = { message: null, tone: null };

const occurredAtSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a valid date and time.");

const cashSchema = z.object({
  saleNumber: z.string().trim().min(1).max(40),
  amountGhs: z.string(),
  occurredAt: occurredAtSchema,
});

const momoSchema = z.object({
  originalReference: z.string().trim().min(1).max(40),
  refundReference: z.string().trim().min(1).max(40),
  medicineId: z.string().uuid(),
  amountGhs: z.string(),
  occurredAt: occurredAtSchema,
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

function parseOccurredAt(value: string): Date | null {
  const parsed = new Date(`${value}:00Z`);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function resultState(result: MoneyBackResult): MoneyBackFormState {
  revalidatePath("/sales/money-backs");
  return result.status === "matched"
    ? { message: "Recorded and matched to the sale.", tone: "success" }
    : {
        message: `Recorded for the owner to review: ${result.message}`,
        tone: "error",
      };
}

function errorState(error: unknown): MoneyBackFormState {
  if (error instanceof ForbiddenError) {
    return { ...initialState, message: "You cannot record money-backs here.", tone: "error" };
  }
  if (error instanceof SaleValidationError) {
    return { ...initialState, message: error.message, tone: "error" };
  }
  throw error;
}

export async function recordCashMoneyBackAction(
  _previousState: MoneyBackFormState,
  formData: FormData,
): Promise<MoneyBackFormState> {
  const parsed = cashSchema.safeParse({
    saleNumber: formString(formData, "saleNumber"),
    amountGhs: formString(formData, "amountGhs"),
    occurredAt: formString(formData, "occurredAt"),
  });
  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? "Check the money-back details.",
      tone: "error",
    };
  }

  let amountPesewas: number;
  try {
    amountPesewas = toPesewas(parsed.data.amountGhs);
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : "Enter a valid amount.",
      tone: "error",
    };
  }
  const occurredAt = parseOccurredAt(parsed.data.occurredAt);
  if (!occurredAt) {
    return { message: "Enter a valid date and time.", tone: "error" };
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
    const result = await recordCashMoneyBack(scope, access, {
      saleNumber: parsed.data.saleNumber,
      occurredAt,
      amountPesewas,
    });
    return resultState(result);
  } catch (error) {
    return errorState(error);
  }
}

export async function recordMomoMoneyBackAction(
  _previousState: MoneyBackFormState,
  formData: FormData,
): Promise<MoneyBackFormState> {
  const parsed = momoSchema.safeParse({
    originalReference: formString(formData, "originalReference"),
    refundReference: formString(formData, "refundReference"),
    medicineId: formString(formData, "medicineId"),
    amountGhs: formString(formData, "amountGhs"),
    occurredAt: formString(formData, "occurredAt"),
  });
  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? "Check the money-back details.",
      tone: "error",
    };
  }

  let amountPesewas: number;
  try {
    amountPesewas = toPesewas(parsed.data.amountGhs);
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : "Enter a valid amount.",
      tone: "error",
    };
  }
  const occurredAt = parseOccurredAt(parsed.data.occurredAt);
  if (!occurredAt) {
    return { message: "Enter a valid date and time.", tone: "error" };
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
    const result = await recordMomoMoneyBack(scope, access, {
      originalReference: parsed.data.originalReference,
      refundReference: parsed.data.refundReference,
      occurredAt,
      medicineId: parsed.data.medicineId,
      amountPesewas,
    });
    return resultState(result);
  } catch (error) {
    return errorState(error);
  }
}
