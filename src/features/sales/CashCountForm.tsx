"use client";

import { useActionState } from "react";
import {
  recordCashCountAction,
  type CashCountState,
} from "@/app/(app)/sales/cash-count/actions";
import { formatSignedPesewas } from "@/features/sales/format";

type CashCountFormProps = {
  expectedPesewas: number;
  alreadyCounted: boolean;
  countedPesewas: number | null;
  differencePesewas: number | null;
  businessDate: string;
};

const initialState: CashCountState = { message: null, tone: null };

const cardClass = "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";
const buttonClass =
  "min-h-11 w-full rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60";

function formatDifference(pesewas: number): string {
  return pesewas < 0
    ? `-${formatSignedPesewas(Math.abs(pesewas))}`
    : formatSignedPesewas(pesewas);
}

function FormMessage({ state }: { state: CashCountState }) {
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

export function CashCountForm({
  expectedPesewas,
  alreadyCounted,
  countedPesewas,
  differencePesewas,
  businessDate,
}: CashCountFormProps) {
  const [state, formAction, pending] = useActionState(
    recordCashCountAction,
    initialState,
  );

  return (
    <section className={cardClass}>
      <h2 className="mb-5 text-lg font-semibold text-stone-900">
        Daily cash count
      </h2>

      <div className="space-y-4">
        <div>
          <p className={labelClass}>Expected cash in the drawer</p>
          <p className="mt-1 text-lg font-semibold text-stone-900">
            {formatSignedPesewas(expectedPesewas)}
          </p>
        </div>

        {alreadyCounted ? (
          <>
            <div>
              <p className={labelClass}>Saved count</p>
              <p className="mt-1 text-sm text-stone-900">
                {countedPesewas === null ? "—" : formatSignedPesewas(countedPesewas)}
              </p>
            </div>
            <div>
              <p className={labelClass}>Difference</p>
              <p className="mt-1 text-sm text-stone-900">
                {differencePesewas === null
                  ? "—"
                  : formatDifference(differencePesewas)}
              </p>
            </div>
          </>
        ) : (
          <form action={formAction} className="space-y-4">
            <input name="businessDate" type="hidden" value={businessDate} />
            <div>
              <label className={labelClass} htmlFor="countedGhs">
                Counted cash (GHS)
              </label>
              <input
                className={fieldClass}
                id="countedGhs"
                inputMode="decimal"
                name="countedGhs"
                required
                type="text"
              />
            </div>
            <button className={buttonClass} disabled={pending} type="submit">
              Save count
            </button>
            <FormMessage state={state} />
          </form>
        )}
      </div>
    </section>
  );
}
