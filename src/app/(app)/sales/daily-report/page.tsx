import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { DailyReportView } from "@/features/sales/DailyReportView";
import { accraToday } from "@/lib/time";
import { auth } from "@/server/auth";
import { loadScope } from "@/server/auth/scope";
import { getDailyCashReport } from "@/server/data/daily-cash";
import { getDailyMoneyBackReport } from "@/server/data/money-backs";
import { PERMISSIONS } from "@/server/data/permissions";
import { can, requireBranch } from "@/server/data/scope";

type DailyReportPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function SignedInDailyReport({ searchParams }: DailyReportPageProps) {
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
    can(scope, id, PERMISSIONS.reportViewBranch),
  );

  if (!branchId) {
    return (
      <p className="text-sm text-stone-600">
        You need report access to see the daily report.
      </p>
    );
  }

  const access = await requireBranch(scope, branchId, PERMISSIONS.reportViewBranch);
  const query = await searchParams;
  const requestedDate = query.date;
  const businessDate =
    requestedDate === undefined
      ? accraToday()
      : typeof requestedDate === "string"
        ? requestedDate
        : "";

  if (!datePattern.test(businessDate)) {
    return <p className="text-sm text-stone-600">Choose a valid date.</p>;
  }

  const [moneyBackReport, cashReport] = await Promise.all([
    getDailyMoneyBackReport(scope, access, businessDate),
    getDailyCashReport(scope, access, businessDate),
  ]);

  return (
    <DailyReportView
      cashMoneyBackPesewas={moneyBackReport.cashMoneyBackPesewas}
      cashSalesPesewas={cashReport.cashSalesPesewas}
      countedPesewas={cashReport.countedPesewas}
      date={businessDate}
      differencePesewas={cashReport.differencePesewas}
      expectedPesewas={cashReport.expectedPesewas}
      flagged={moneyBackReport.flagged}
      flaggedCount={moneyBackReport.flaggedCount}
      momoMoneyBackPesewas={moneyBackReport.momoMoneyBackPesewas}
      netPesewas={moneyBackReport.netPesewas}
    />
  );
}

export default function DailyReportPage({ searchParams }: DailyReportPageProps) {
  return (
    <main className="w-full">
      <Suspense fallback={<p>Loading daily report…</p>}>
        <SignedInDailyReport searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
