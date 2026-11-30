import { formatPesewas, formatSignedPesewas } from "@/features/sales/format";

type DailyReportFlaggedEntry = {
  occurredAt: Date;
  method: string;
  amountPesewas: number;
  flagReason: string | null;
  originalReference: string | null;
  refundReference: string | null;
  acknowledgedAt: Date | null;
  acknowledgedNote: string | null;
};

type DailyReportViewProps = {
  date: string;
  cashSalesPesewas: number;
  cashMoneyBackPesewas: number;
  momoMoneyBackPesewas: number;
  netPesewas: number;
  expectedPesewas: number;
  countedPesewas: number | null;
  differencePesewas: number | null;
  flagged: DailyReportFlaggedEntry[];
  flaggedCount: number;
};

const cardClass = "min-w-0 rounded-2xl border border-stone-200 bg-white/70 p-5 md:p-6";
const labelClass = "block text-xs font-semibold text-stone-700";
const fieldClass =
  "min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-teal-600";
const buttonClass =
  "min-h-11 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800";

function formatOccurredAt(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(value);
}

function formatAccraDate(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "Africa/Accra",
  }).format(value);
}

function formatAccraTime(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(value);
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className={labelClass}>{label}</p>
      <p className="mt-1 text-sm text-stone-900">{value}</p>
    </div>
  );
}

export function DailyReportView({
  date,
  cashSalesPesewas,
  cashMoneyBackPesewas,
  momoMoneyBackPesewas,
  netPesewas,
  expectedPesewas,
  countedPesewas,
  differencePesewas,
  flagged,
  flaggedCount,
}: DailyReportViewProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Daily report</h1>
        <p className="text-sm text-stone-600">
          Cash, money-backs, and flagged entries for the selected Accra date.
        </p>
      </div>

      <form action="/sales/daily-report" className="flex flex-wrap items-end gap-3" method="get">
        <div className="min-w-48">
          <label className={labelClass} htmlFor="report-date">
            Date
          </label>
          <input
            className={`${fieldClass} mt-1`}
            defaultValue={date}
            id="report-date"
            name="date"
            type="date"
          />
        </div>
        <button className={buttonClass} type="submit">
          View report
        </button>
      </form>

      <section className={cardClass}>
        <h2 className="mb-5 text-lg font-semibold text-stone-900">Totals</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Metric label="Cash sales" value={formatPesewas(cashSalesPesewas)} />
          <Metric
            label="Cash money-back"
            value={formatPesewas(cashMoneyBackPesewas)}
          />
          <Metric
            label="MoMo money-back"
            value={formatPesewas(momoMoneyBackPesewas)}
          />
          <Metric label="Net" value={formatSignedPesewas(netPesewas)} />
          <Metric
            label="Expected drawer cash"
            value={formatSignedPesewas(expectedPesewas)}
          />
          <Metric
            label="Counted cash"
            value={
              countedPesewas === null ? "Not counted yet" : formatPesewas(countedPesewas)
            }
          />
          <Metric
            label="Difference"
            value={
              differencePesewas === null ? "" : formatSignedPesewas(differencePesewas)
            }
          />
        </div>
      </section>

      <section className={cardClass}>
        <h2 className="mb-5 text-lg font-semibold text-stone-900">
          Flagged money-backs ({flaggedCount})
        </h2>
        {flagged.length === 0 ? (
          <p className="text-sm text-stone-600">
            No flagged money-backs for this date.
          </p>
        ) : (
          <div className="space-y-4">
            {flagged.map((entry, index) => (
              <article
                className="rounded-xl border border-stone-200 p-4"
                key={`${entry.occurredAt.toISOString()}-${index}`}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Metric
                    label="Date and time"
                    value={formatOccurredAt(entry.occurredAt)}
                  />
                  <Metric label="Method" value={entry.method} />
                  <Metric
                    label="Amount"
                    value={formatPesewas(entry.amountPesewas)}
                  />
                  <Metric label="Reason" value={entry.flagReason ?? "—"} />
                  <Metric
                    label="Original reference"
                    value={entry.originalReference ?? "—"}
                  />
                  <Metric
                    label="Refund reference"
                    value={entry.refundReference ?? "—"}
                  />
                </div>
                {entry.acknowledgedAt ? (
                  <p className="mt-3 text-sm text-stone-600">
                    Acknowledged on {formatAccraDate(entry.acknowledgedAt)} at{" "}
                    {formatAccraTime(entry.acknowledgedAt)}, Accra time
                    {entry.acknowledgedNote ? (
                      <>
                        <br />
                        {entry.acknowledgedNote}
                      </>
                    ) : null}
                  </p>
                ) : (
                  <p className="mt-3 text-sm text-stone-600">Awaiting review</p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
