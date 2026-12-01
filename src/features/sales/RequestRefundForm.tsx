"use client";

import { useActionState } from "react";
import {
  refundAction,
  type RefundRequestState,
} from "@/app/(app)/sales/actions";

type RequestRefundFormProps = {
  branchId: string;
  saleId: string;
};

const initialState: RefundRequestState = { message: null, tone: null };

export default function RequestRefundForm({
  branchId,
  saleId,
}: RequestRefundFormProps) {
  const [state, formAction, pending] = useActionState(
    refundAction,
    initialState,
  );

  return (
    <form action={formAction} className="mt-4 space-y-4">
      <input name="saleId" type="hidden" value={saleId} />
      <input name="branchId" type="hidden" value={branchId} />
      <label className="flex items-start gap-3 text-sm text-stone-700">
        <input
          className="mt-1 size-4 accent-teal-700"
          name="confirmedAtCounter"
          type="checkbox"
        />
        <span>
          The customer is still at the counter and has not left with the
          medicine.
        </span>
      </label>
      <div>
        <label
          className="text-xs font-semibold text-stone-700"
          htmlFor="refund-reason"
        >
          Reason for refund
        </label>
        <textarea
          className="mt-2 min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600"
          id="refund-reason"
          maxLength={200}
          minLength={5}
          name="reason"
          required
          rows={2}
        />
      </div>
      <button
        className="inline-flex min-h-11 items-center justify-center rounded-full bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
        disabled={pending}
        type="submit"
      >
        {pending ? "Recording…" : "Record refund"}
      </button>
      {state.message ? (
        <p
          className={
            state.tone === "success"
              ? "text-sm font-medium text-emerald-700"
              : "text-sm font-medium text-rose-700"
          }
          role="status"
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
