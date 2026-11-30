import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { FlaggedMoneyBacks } from "@/features/sales/FlaggedMoneyBacks";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { listUnacknowledgedFlaggedMoneyBacks } from "@/server/data/money-back-review";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

async function SignedInFlaggedMoneyBacks() {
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
        Only the owner can review flagged money-backs.
      </p>
    );
  }

  const access = await requireBranch(scope, branchId, PERMISSIONS.saleRefund);
  const entries = await listUnacknowledgedFlaggedMoneyBacks(scope, access);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">
          Flagged money-backs
        </h1>
        <p className="text-sm text-stone-600">
          Review refunds that could not be matched to a sale.
        </p>
      </div>
      <FlaggedMoneyBacks entries={entries} />
    </div>
  );
}

export default function FlaggedMoneyBacksPage() {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading flagged money-backs…</p>}>
        <SignedInFlaggedMoneyBacks />
      </Suspense>
    </main>
  );
}
