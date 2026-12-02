"use client";

import { useActionState } from "react";
import {
  acceptInvitationAction,
  type AcceptInvitationActionState,
} from "@/app/invite/[token]/actions";

const initialState: AcceptInvitationActionState = {
  message: null,
  tone: null,
};
const fieldClass =
  "w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";

export function AcceptInvitationForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(
    acceptInvitationAction,
    initialState,
  );

  return (
    <form action={formAction} className="space-y-4">
      <input name="token" type="hidden" value={token} />
      <div className="space-y-2">
        <label className="block text-sm font-medium" htmlFor="invite-password">
          Password
        </label>
        <input
          autoComplete="new-password"
          className={fieldClass}
          id="invite-password"
          maxLength={128}
          minLength={10}
          name="password"
          required
          type="password"
        />
      </div>
      <div className="space-y-2">
        <label
          className="block text-sm font-medium"
          htmlFor="invite-confirm-password"
        >
          Confirm password
        </label>
        <input
          autoComplete="new-password"
          className={fieldClass}
          id="invite-confirm-password"
          maxLength={128}
          minLength={10}
          name="confirmPassword"
          required
          type="password"
        />
      </div>
      <button
        className="w-full rounded-xl bg-teal-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
        disabled={pending}
        type="submit"
      >
        {pending ? "Setting password…" : "Set password"}
      </button>
      {state.message ? (
        <p
          className={`text-sm ${state.tone === "success" ? "text-emerald-700" : "text-rose-700"}`}
          role={state.tone === "error" ? "alert" : "status"}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
