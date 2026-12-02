"use client";

import { useActionState, type FormEvent } from "react";
import {
  destroyAction,
  releaseAction,
  type QuarantineActionState,
} from "@/app/(app)/stock/quarantine/actions";

const initialState: QuarantineActionState = {
  message: null,
  tone: null,
};
const buttonClass =
  "min-h-10 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60";

function StatusMessage({ state }: { state: QuarantineActionState }) {
  if (!state.message) return null;

  return (
    <p
      className={`text-sm ${state.tone === "success" ? "text-emerald-700" : "text-rose-700"}`}
      role="status"
    >
      {state.message}
    </p>
  );
}

export function QuarantineRowActions({
  branchId,
  quarantineId,
  canDestroy,
}: {
  branchId: string;
  quarantineId: string;
  canDestroy: boolean;
}) {
  const [releaseState, releaseFormAction, releasePending] = useActionState(
    async (
      _previousState: QuarantineActionState,
      formData: FormData,
    ) => releaseAction(formData),
    initialState,
  );
  const [destroyState, destroyFormAction, destroyPending] = useActionState(
    async (
      _previousState: QuarantineActionState,
      formData: FormData,
    ) => destroyAction(formData),
    initialState,
  );

  function confirmDestroy(event: FormEvent<HTMLFormElement>) {
    if (!window.confirm("Destroy these expired units? This cannot be undone.")) {
      event.preventDefault();
    }
  }

  return (
    <div className="mt-5 space-y-3 border-t border-stone-200 pt-4">
      <div className="flex flex-wrap gap-3">
        <form action={releaseFormAction}>
          <input name="quarantineId" type="hidden" value={quarantineId} />
          <input name="branchId" type="hidden" value={branchId} />
          <button
            className={buttonClass}
            disabled={releasePending}
            type="submit"
          >
            {releasePending ? "Releasing…" : "Release"}
          </button>
        </form>
        {canDestroy ? (
          <form action={destroyFormAction} onSubmit={confirmDestroy}>
            <input name="quarantineId" type="hidden" value={quarantineId} />
            <input name="branchId" type="hidden" value={branchId} />
            <button
              className="min-h-10 rounded-xl border border-rose-300 px-4 text-sm font-semibold text-rose-800 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={destroyPending}
              type="submit"
            >
              {destroyPending ? "Destroying…" : "Destroy"}
            </button>
          </form>
        ) : null}
      </div>
      <StatusMessage state={releaseState} />
      {canDestroy ? <StatusMessage state={destroyState} /> : null}
    </div>
  );
}
