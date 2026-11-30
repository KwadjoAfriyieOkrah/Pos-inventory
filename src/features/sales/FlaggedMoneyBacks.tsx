"use client";

import { useActionState } from "react";
import {
  acknowledgeAction,
  type AcknowledgeFormState,
} from "@/app/(app)/sales/flagged/actions";
import { formatPesewas } from "@/features/sales/format";

export type FlaggedMoneyBackEntry = {
  id: string;
  occurredAt: string;
  method: string;
  amountPesewas: number;
  flagReason: string | null;
  originalReference: string | null;
  refundReference: string | null;
};

const initialState: AcknowledgeFormState = { message: null, tone: null };

const cardClass = "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";
const buttonClass =
  "min-h-11 w-full rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60";

function formatOccurredAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(date);
}

function FormMessage({ state }: { state: AcknowledgeFormState }) {
  if (!state.message) {
    return null;
  }

  return (
    <p
      aria-live="polite"
      role="status"
      className={`text-sm ${state.tone === "success" ? "text-emerald-700" : "text-rose-700"}`}
    >
      {state.message}
    </p>
  );
}

function FlaggedEntry({ entry }: { entry: FlaggedMoneyBackEntry }) {
  const [state, formAction, pending] = useActionState(
    acknowledgeAction,
    initialState,
  );

  return (
    <article className={cardClass}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <p className={labelClass}>Date and time</p>
          <p className="mt-1 text-sm text-stone-900">
            {formatOccurredAt(entry.occurredAt)}
          </p>
        </div>
        <div>
          <p className={labelClass}>Method</p>
          <p className="mt-1 text-sm text-stone-900">{entry.method}</p>
        </div>
        <div>
          <p className={labelClass}>Amount</p>
          <p className="mt-1 text-sm text-stone-900">
            {formatPesewas(entry.amountPesewas)}
          </p>
        </div>
        <div>
          <p className={labelClass}>Reason</p>
          <p className="mt-1 text-sm text-stone-900">
            {entry.flagReason ?? "—"}
          </p>
        </div>
        <div>
          <p className={labelClass}>Original reference</p>
          <p className="mt-1 text-sm text-stone-900">
            {entry.originalReference ?? "—"}
          </p>
        </div>
        <div>
          <p className={labelClass}>Refund reference</p>
          <p className="mt-1 text-sm text-stone-900">
            {entry.refundReference ?? "—"}
          </p>
        </div>
      </div>

      <form action={formAction} className="mt-5 space-y-4">
        <input name="moneyBackId" type="hidden" value={entry.id} />
        <div>
          <label className={labelClass} htmlFor={`note-${entry.id}`}>
            Review note
          </label>
          <textarea
            className={fieldClass}
            id={`note-${entry.id}`}
            maxLength={200}
            minLength={5}
            name="note"
            required
            rows={3}
          />
        </div>
        <button className={buttonClass} disabled={pending} type="submit">
          Acknowledge
        </button>
        <FormMessage state={state} />
      </form>
    </article>
  );
}

export function FlaggedMoneyBacks({ entries }: { entries: FlaggedMoneyBackEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="text-sm text-stone-600">
        No flagged money-backs are waiting for review.
      </p>
    );
  }

  return (
    <section className="space-y-5">
      {entries.map((entry) => (
        <FlaggedEntry entry={entry} key={entry.id} />
      ))}
    </section>
  );
}
