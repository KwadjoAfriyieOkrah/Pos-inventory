"use client";

import { useActionState } from "react";
import {
  inviteStaffAction,
  type InviteStaffActionState,
} from "@/app/(app)/staff/actions";

const initialState: InviteStaffActionState = { message: null, tone: null };
const cardClass =
  "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";
const buttonClass =
  "min-h-11 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60";

export function InviteStaffForm({ branchId }: { branchId: string }) {
  const [state, formAction, pending] = useActionState(
    inviteStaffAction,
    initialState,
  );

  return (
    <form action={formAction} className={`${cardClass} max-w-2xl space-y-4`}>
      <input name="branchId" type="hidden" value={branchId} />
      <div>
        <label className={labelClass} htmlFor="staff-email">
          Email
        </label>
        <input
          autoComplete="email"
          className={fieldClass}
          id="staff-email"
          maxLength={254}
          name="email"
          required
          type="email"
        />
      </div>
      <div>
        <label className={labelClass} htmlFor="staff-full-name">
          Full name
        </label>
        <input
          autoComplete="name"
          className={fieldClass}
          id="staff-full-name"
          maxLength={120}
          name="fullName"
          required
          type="text"
        />
      </div>
      <div>
        <label className={labelClass} htmlFor="staff-role">
          Role
        </label>
        <select
          className={fieldClass}
          defaultValue="cashier"
          id="staff-role"
          name="roleCode"
          required
        >
          <option value="cashier">Cashier</option>
          <option value="owner">Owner</option>
        </select>
      </div>
      <button className={buttonClass} disabled={pending} type="submit">
        {pending ? "Sending…" : "Send invitation"}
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
  );
}
