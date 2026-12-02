import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { MoneyBackForms } from "@/features/sales/MoneyBackForms";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import {
  COUNTER_TERMINAL_REQUIRED_MESSAGE,
  getCounterTerminal,
} from "@/server/auth/terminal";
import { listSaleableMedicines } from "@/server/data/catalog";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

async function SignedInMoneyBacks() {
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
    can(scope, id, PERMISSIONS.saleCreate),
  );

  if (!branchId) {
    return (
      <p className="text-sm text-stone-600">
        You do not have permission to record money-backs.
      </p>
    );
  }

  const access = await requireBranch(scope, branchId, PERMISSIONS.saleCreate);
  if (!(await getCounterTerminal())) {
    return (
      <p className="text-sm text-stone-600">{COUNTER_TERMINAL_REQUIRED_MESSAGE}</p>
    );
  }
  const medicines = await listSaleableMedicines(scope, access);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Money-backs</h1>
        <p className="text-sm text-stone-600">
          Record a cash or MoMo refund against a sale.
        </p>
      </div>
      <MoneyBackForms medicines={medicines} />
    </div>
  );
}

export default function MoneyBacksPage() {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading money-backs…</p>}>
        <SignedInMoneyBacks />
      </Suspense>
    </main>
  );
}
