import { z } from "zod";

export type RefundFormParseResult =
  | {
      ok: true;
      saleId: string;
      branchId: string;
      reason: string;
      confirmedAtCounter: boolean;
    }
  | { ok: false; message: string };

const refundFormSchema = z.object({
  saleId: z.string().uuid(),
  branchId: z.string().uuid(),
  reason: z
    .string()
    .trim()
    .min(5, "Give a reason of at least 5 characters.")
    .max(200, "Keep the reason under 200 characters."),
});

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export function parseRefundForm(formData: FormData): RefundFormParseResult {
  const parsed = refundFormSchema.safeParse({
    saleId: formString(formData, "saleId"),
    branchId: formString(formData, "branchId"),
    reason: formString(formData, "reason"),
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Check the sale and reason.",
    };
  }

  return {
    ok: true,
    ...parsed.data,
    confirmedAtCounter: formData.get("confirmedAtCounter") === "on",
  };
}
