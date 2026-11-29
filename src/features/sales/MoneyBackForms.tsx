"use client";

import { useActionState } from "react";
import {
  recordCashMoneyBackAction,
  recordMomoMoneyBackAction,
  type MoneyBackFormState,
} from "@/app/(app)/sales/money-backs/actions";

type MedicineOption = {
  id: string;
  name: string;
};

const initialState: MoneyBackFormState = { message: null, tone: null };

const cardClass = "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";
const buttonClass =
  "min-h-11 w-full rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60";

function currentAccraDateTimeLocal(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "00";

  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function FormMessage({ state }: { state: MoneyBackFormState }) {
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

export function MoneyBackForms({ medicines }: { medicines: MedicineOption[] }) {
  const [cashState, cashAction, cashPending] = useActionState(
    recordCashMoneyBackAction,
    initialState,
  );
  const [momoState, momoAction, momoPending] = useActionState(
    recordMomoMoneyBackAction,
    initialState,
  );
  const defaultOccurredAt = currentAccraDateTimeLocal();

  return (
    <section className="grid grid-cols-1 gap-5 md:grid-cols-2">
      <form action={cashAction} className={cardClass}>
        <h2 className="mb-5 text-lg font-semibold text-stone-900">
          Cash money-back
        </h2>

        <div className="space-y-4">
          <div>
            <label className={labelClass} htmlFor="cash-saleNumber">
              Sale number
            </label>
            <input
              className={fieldClass}
              id="cash-saleNumber"
              maxLength={40}
              name="saleNumber"
              required
              type="text"
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="cash-amountGhs">
              Refund amount (GHS)
            </label>
            <input
              className={fieldClass}
              id="cash-amountGhs"
              inputMode="decimal"
              name="amountGhs"
              required
              type="text"
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="cash-occurredAt">
              Date and time
            </label>
            <input
              className={fieldClass}
              defaultValue={defaultOccurredAt}
              id="cash-occurredAt"
              name="occurredAt"
              required
              suppressHydrationWarning
              type="datetime-local"
            />
          </div>
        </div>

        <button className={`${buttonClass} mt-6`} disabled={cashPending} type="submit">
          Record cash money-back
        </button>
        <div className="mt-3">
          <FormMessage state={cashState} />
        </div>
      </form>

      <form action={momoAction} className={cardClass}>
        <h2 className="mb-5 text-lg font-semibold text-stone-900">
          MoMo money-back
        </h2>

        <div className="space-y-4">
          <div>
            <label className={labelClass} htmlFor="momo-originalReference">
              Original sale reference
            </label>
            <input
              className={fieldClass}
              id="momo-originalReference"
              maxLength={40}
              name="originalReference"
              required
              type="text"
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="momo-refundReference">
              Refund reference
            </label>
            <input
              className={fieldClass}
              id="momo-refundReference"
              maxLength={40}
              name="refundReference"
              required
              type="text"
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="momo-medicineId">
              Medicine
            </label>
            <select
              className={fieldClass}
              defaultValue=""
              id="momo-medicineId"
              name="medicineId"
              required
            >
              <option disabled value="">
                Select a medicine
              </option>
              {medicines.map((medicine) => (
                <option key={medicine.id} value={medicine.id}>
                  {medicine.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass} htmlFor="momo-amountGhs">
              Refund amount (GHS)
            </label>
            <input
              className={fieldClass}
              id="momo-amountGhs"
              inputMode="decimal"
              name="amountGhs"
              required
              type="text"
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="momo-occurredAt">
              Date and time
            </label>
            <input
              className={fieldClass}
              defaultValue={defaultOccurredAt}
              id="momo-occurredAt"
              name="occurredAt"
              required
              suppressHydrationWarning
              type="datetime-local"
            />
          </div>
        </div>

        <button className={`${buttonClass} mt-6`} disabled={momoPending} type="submit">
          Record MoMo money-back
        </button>
        <div className="mt-3">
          <FormMessage state={momoState} />
        </div>
      </form>
    </section>
  );
}
