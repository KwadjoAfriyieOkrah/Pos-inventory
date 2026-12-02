import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { accraToday } from "@/lib/time";
import { QuarantineRowActions } from "@/features/stock/QuarantineRowActions";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { listHeldQuarantine } from "@/server/data/stock-quarantine";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

const cardClass =
  "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(new Date(value));
}

async function SignedInQuarantine() {
  await connection();

  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const scope = await loadScope(
    session.user.id,
    session.user.organizationId,
  );
  const branchId = [...scope.branches.keys()].find((id) =>
    can(scope, id, PERMISSIONS.saleRefund),
  );

  if (!branchId) {
    return (
      <p className="text-sm text-stone-600">
        Only the owner can release returned stock.
      </p>
    );
  }

  const access = await requireBranch(scope, branchId, PERMISSIONS.saleRefund);
  const rows = await listHeldQuarantine(scope, access);
  const today = accraToday();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">
          Returned stock
        </h1>
        <p className="text-sm text-stone-600">
          Review returned units held aside from saleable stock.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-stone-600">
          No returned stock is waiting for release.
        </p>
      ) : (
        <section className="space-y-5">
          {rows.map((row) => (
            <article className={cardClass} key={row.id}>
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <dt className={labelClass}>Medicine</dt>
                  <dd className="mt-1 text-sm text-stone-900">
                    {row.medicineName}
                  </dd>
                </div>
                <div>
                  <dt className={labelClass}>Batch</dt>
                  <dd className="mt-1 text-sm text-stone-900">
                    {row.batchNumber}
                  </dd>
                </div>
                <div>
                  <dt className={labelClass}>Expiry</dt>
                  <dd className="mt-1 text-sm text-stone-900">
                    {row.expiryDate}
                  </dd>
                </div>
                <div>
                  <dt className={labelClass}>Quantity</dt>
                  <dd className="mt-1 text-sm text-stone-900">
                    {row.quantity}
                  </dd>
                </div>
                <div>
                  <dt className={labelClass}>Refund sale</dt>
                  <dd className="mt-1 text-sm text-stone-900">
                    {row.refundSaleNumber}
                  </dd>
                </div>
                <div>
                  <dt className={labelClass}>Held since</dt>
                  <dd className="mt-1 text-sm text-stone-900">
                    {formatDateTime(row.createdAt)}
                  </dd>
                </div>
              </dl>
              <QuarantineRowActions
                branchId={branchId}
                canDestroy={row.expiryDate < today}
                quarantineId={row.id}
              />
            </article>
          ))}
        </section>
      )}
    </div>
  );
}

export default function QuarantinePage() {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading returned stock…</p>}>
        <SignedInQuarantine />
      </Suspense>
    </main>
  );
}
