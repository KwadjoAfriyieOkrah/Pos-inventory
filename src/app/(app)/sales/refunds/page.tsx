import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { accraToday } from "@/lib/time";
import { RefundReview } from "@/features/sales/RefundReview";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { listRefundsForReview } from "@/server/data/refund-review";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

async function SignedInRefunds() {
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
        Only the owner can review refunds.
      </p>
    );
  }

  const access = await requireBranch(scope, branchId, PERMISSIONS.saleRefund);
  const businessDate = accraToday();
  const refunds = await listRefundsForReview(
    scope,
    access,
    businessDate,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Refunds</h1>
        <p className="text-sm text-stone-600">
          Review refunds completed today ({businessDate}).
        </p>
      </div>
      <RefundReview branchId={branchId} refunds={refunds} />
    </div>
  );
}

export default function RefundsPage() {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading refunds…</p>}>
        <SignedInRefunds />
      </Suspense>
    </main>
  );
}
