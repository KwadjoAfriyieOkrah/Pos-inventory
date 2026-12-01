"use client";

import { useActionState } from "react";
import {
  acknowledgeRefundAction,
  type RefundReviewFormState,
} from "@/app/(app)/sales/refunds/actions";
import { formatPesewas } from "@/features/sales/format";

export type RefundReviewEntry = {
  id: string;
  saleNumber: string;
  amountPesewas: number;
  reason: string;
  requestedBy: string;
  completedAt: string;
  acknowledgedAt: string | null;
  note: string | null;
};

const initialState: RefundReviewFormState = { message: null, tone: null };
const cardClass =
  "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";
const buttonClass =
  "min-h-11 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(new Date(value));
}

function RefundEntry({
  branchId,
  entry,
}: {
  branchId: string;
  entry: RefundReviewEntry;
}) {
  const [state, formAction, pending] = useActionState(
    acknowledgeRefundAction,
    initialState,
  );

  return (
    <article className={cardClass}>
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <dt className={labelClass}>Sale</dt>
          <dd className="mt-1 text-sm text-stone-900">{entry.saleNumber}</dd>
        </div>
        <div>
          <dt className={labelClass}>Refund amount</dt>
          <dd className="mt-1 text-sm text-stone-900">
            {formatPesewas(entry.amountPesewas)}
          </dd>
        </div>
        <div>
          <dt className={labelClass}>Completed</dt>
          <dd className="mt-1 text-sm text-stone-900">
            {formatDate(entry.completedAt)}
          </dd>
        </div>
        <div>
          <dt className={labelClass}>Pharmacist</dt>
          <dd className="mt-1 text-sm text-stone-900">{entry.requestedBy}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className={labelClass}>Reason</dt>
          <dd className="mt-1 text-sm text-stone-900">{entry.reason}</dd>
        </div>
      </dl>

      {entry.acknowledgedAt ? (
        <div className="mt-5 border-t border-stone-200 pt-4">
          <p className="text-sm font-semibold text-emerald-700">
            Acknowledged {formatDate(entry.acknowledgedAt)}
          </p>
          <p className="mt-2 text-sm text-stone-700">{entry.note}</p>
        </div>
      ) : (
        <div className="mt-5 border-t border-stone-200 pt-4">
          <p className="text-sm font-semibold text-amber-800">Awaiting review</p>
          <form action={formAction} className="mt-4 space-y-4">
            <input name="refundId" type="hidden" value={entry.id} />
            <input name="branchId" type="hidden" value={branchId} />
            <div>
              <label className={labelClass} htmlFor={`refund-note-${entry.id}`}>
                Review note
              </label>
              <textarea
                className={fieldClass}
                id={`refund-note-${entry.id}`}
                maxLength={200}
                minLength={5}
                name="note"
                required
                rows={3}
              />
            </div>
            <button className={buttonClass} disabled={pending} type="submit">
              {pending ? "Acknowledging…" : "Acknowledge refund"}
            </button>
            {state.message ? (
              <p
                className={`text-sm ${state.tone === "success" ? "text-emerald-700" : "text-rose-700"}`}
                role="status"
              >
                {state.message}
              </p>
            ) : null}
          </form>
        </div>
      )}
    </article>
  );
}

export function RefundReview({
  branchId,
  refunds,
}: {
  branchId: string;
  refunds: RefundReviewEntry[];
}) {
  if (refunds.length === 0) {
    return (
      <p className="text-sm text-stone-600">No refunds recorded today.</p>
    );
  }

  return (
    <section className="space-y-5">
      {refunds.map((entry) => (
        <RefundEntry branchId={branchId} entry={entry} key={entry.id} />
      ))}
    </section>
  );
}
