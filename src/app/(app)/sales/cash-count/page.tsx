import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CashCountForm } from "@/features/sales/CashCountForm";
import { accraToday } from "@/lib/time";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import {
  COUNTER_TERMINAL_REQUIRED_MESSAGE,
  getCounterTerminal,
} from "@/server/auth/terminal";
import { getDailyCashReport } from "@/server/data/daily-cash";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

async function SignedInCashCount() {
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
        You do not have permission to record cash counts.
      </p>
    );
  }

  let access = await requireBranch(scope, branchId, PERMISSIONS.saleCreate);

  if (!can(scope, branchId, PERMISSIONS.reportViewBranch)) {
    return (
      <p className="text-sm text-stone-600">
        You need report access to see the expected cash.
      </p>
    );
  }

  access = await requireBranch(scope, branchId, PERMISSIONS.reportViewBranch);
  if (!(await getCounterTerminal())) {
    return (
      <p className="text-sm text-stone-600">{COUNTER_TERMINAL_REQUIRED_MESSAGE}</p>
    );
  }
  const businessDate = accraToday();
  const report = await getDailyCashReport(scope, access, businessDate);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Cash count</h1>
        <p className="text-sm text-stone-600">
          Compare the cash in the drawer with today’s expected total.
        </p>
      </div>
      <CashCountForm
        expectedPesewas={report.expectedPesewas}
        alreadyCounted={report.countedPesewas !== null}
        countedPesewas={report.countedPesewas}
        differencePesewas={report.differencePesewas}
        businessDate={businessDate}
      />
    </div>
  );
}

export default function CashCountPage() {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading cash count…</p>}>
        <SignedInCashCount />
      </Suspense>
    </main>
  );
}
