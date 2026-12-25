import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import {
  MEDIAN_FRT_BASELINE_HOURS,
  SLA_FIRST_RESPONSE_TARGET_HOURS,
  SLA_RESOLUTION_TARGET_HOURS,
} from '../config/constants';
import { useApp } from '../context/AppContext';
import {
  calculateOwnerAnalytics,
  formatDurationHours,
  formatRelativeAge,
} from '../domain/metrics';
import { AdminAiDiagnosticsPanel } from '../components/admin/AdminAiDiagnosticsPanel';
import { AdminViewTabs } from '../components/admin/AdminViewTabs';
import { TicketStatusLabel } from '../components/shared/StatusText';

export function AdminOverviewPage() {
  const { tickets, refreshTickets, loading } = useApp();

  const analytics = useMemo(() => calculateOwnerAnalytics(tickets, []), [tickets]);

  const unresolvedTickets = useMemo(
    () => tickets.filter((t) => t.status !== 'Resolved'),
    [tickets]
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header + View Tabs */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0B1F3A] sm:text-3xl">
            Business Overview
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Monitor SLA health, unresolved ticket ageing, response speed, and volume across all support categories.
          </p>
          <div className="mt-4">
            <AdminViewTabs />
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refreshTickets()}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50 whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh Metrics</span>
        </button>
      </div>

      {/* Executive KPI Strip */}
      <section aria-label="Executive metrics" className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total Tickets', value: loading ? '—' : String(analytics.total), sub: 'All categories', tone: 'text-[#0B1F3A]' },
          { label: 'Unresolved', value: loading ? '—' : String(analytics.unresolved), sub: 'Open & In Progress', tone: 'text-[#0B1F3A]' },
          {
            label: 'Resolution Rate',
            value:
              loading || analytics.resolutionRatePercent === null
                ? '—'
                : `${analytics.resolutionRatePercent}%`,
            sub: `${analytics.resolved} resolved`,
            tone: 'text-emerald-700',
          },
          {
            label: 'Median First Response',
            value: loading ? '—' : formatDurationHours(analytics.medianFirstResponseHours),
            sub: `vs ${MEDIAN_FRT_BASELINE_HOURS}h baseline`,
            tone: 'text-[#2563EB]',
          },
          {
            label: 'SLA Breached',
            value: loading ? '—' : String(analytics.slaBreachedCount),
            sub: `>${SLA_FIRST_RESPONSE_TARGET_HOURS}h FRT / >${SLA_RESOLUTION_TARGET_HOURS}h res.`,
            tone: analytics.slaBreachedCount > 0 ? 'text-red-700' : 'text-emerald-700',
          },
          {
            label: 'SLA At Risk',
            value: loading ? '—' : String(analytics.slaAtRiskCount),
            sub: 'Nearing threshold',
            tone: analytics.slaAtRiskCount > 0 ? 'text-amber-700' : 'text-[#0B1F3A]',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </p>
            <p className="mt-1 text-xs text-slate-500">{kpi.sub}</p>
          </div>
        ))}
      </section>

      <p className="mt-3 text-xs text-slate-500">
        SLA targets: First Response{' '}
        <strong className="text-slate-700">{SLA_FIRST_RESPONSE_TARGET_HOURS}h</strong> · Resolution{' '}
        <strong className="text-slate-700">{SLA_RESOLUTION_TARGET_HOURS}h</strong> · Historical manual baseline{' '}
        <strong className="text-slate-700">{MEDIAN_FRT_BASELINE_HOURS}h</strong> median FRT.
      </p>

      {/* Potential SLA Breaches & At-Risk Queue */}
      <section className="mt-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A]">
              Potential SLA Breaches &amp; At-Risk Tickets
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Unresolved tickets sorted by urgency so you can reply promptly.
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
            {analytics.slaAlerts.length} flagged
          </span>
        </div>

        {analytics.slaAlerts.length === 0 ? (
          <div className="flex items-center justify-center gap-2 px-6 py-10 text-sm text-emerald-800">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            <span>All unresolved tickets are currently within SLA targets.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3 whitespace-nowrap">Ticket ID</th>
                  <th className="px-5 py-3 whitespace-nowrap">Risk State</th>
                  <th className="px-5 py-3 whitespace-nowrap">Reason</th>
                  <th className="px-5 py-3 whitespace-nowrap">Customer</th>
                  <th className="px-5 py-3 whitespace-nowrap">Category</th>
                  <th className="px-5 py-3 whitespace-nowrap">Status</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analytics.slaAlerts.map(({ ticket, sla }) => (
                  <tr key={ticket.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-[#2563EB] whitespace-nowrap tabular-nums">
                      <Link
                        to={`/admin/tickets/${encodeURIComponent(ticket.id)}`}
                        className="hover:underline"
                      >
                        {ticket.id}
                      </Link>
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      {sla.state === 'breached' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>SLA Breached</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>At Risk</span>
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-700 whitespace-nowrap tabular-nums">
                      {sla.reason}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {ticket.customerName}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {ticket.category}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      <TicketStatusLabel status={ticket.status} />
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <Link
                        to={`/admin/tickets/${encodeURIComponent(ticket.id)}`}
                        className="inline-flex items-center rounded-md bg-[#0B1F3A] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#102B52]"
                      >
                        Open Ticket
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Ageing Breakdown & Category Trends */}
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-[#0B1F3A]">Ageing of Unresolved Tickets</h2>
          <p className="mt-1 text-xs text-slate-600">
            Distribution of all {analytics.unresolved} open and in-progress tickets by age since submission.
          </p>

          <div className="mt-5 space-y-4">
            {analytics.ageingBuckets.map((bucket) => {
              const barColor =
                bucket.key === 'gt19'
                  ? 'bg-red-600'
                  : bucket.key === '12to19'
                    ? 'bg-amber-600'
                    : bucket.key === '4to12'
                      ? 'bg-[#2563EB]'
                      : 'bg-emerald-600';
              return (
                <div key={bucket.key}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium text-[#0B1F3A]">{bucket.label}</span>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      {bucket.count} tickets ({bucket.percent}%)
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${bucket.count > 0 ? Math.max(4, bucket.percent) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {unresolvedTickets.length > 0 && (
            <div className="mt-6 border-t border-slate-100 pt-4">
              <p className="text-xs font-semibold text-slate-600">Oldest unresolved tickets</p>
              <ul className="mt-2 divide-y divide-slate-100 text-xs">
                {[...unresolvedTickets]
                  .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
                  .slice(0, 3)
                  .map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                      <Link
                        to={`/admin/tickets/${encodeURIComponent(t.id)}`}
                        className="font-mono font-semibold text-[#2563EB] hover:underline shrink-0"
                      >
                        {t.id}
                      </Link>
                      <span className="truncate text-slate-700 flex-1">{t.subject}</span>
                      <span className="font-mono text-slate-500 whitespace-nowrap tabular-nums">
                        {formatRelativeAge(t.createdAt)}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-[#0B1F3A]">Ticket Category Trends</h2>
          <p className="mt-1 text-xs text-slate-600">
            Volume and unresolved share across all 9 Orbit Retail support categories.
          </p>

          <div className="mt-5 space-y-3.5">
            {analytics.categoryTrends.map((row) => (
              <div key={row.category}>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-[#0B1F3A]">{row.category}</span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {row.total} total · {row.unresolved} open/active ({row.sharePercent}%)
                  </span>
                </div>
                <div className="mt-1 flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  {row.total > 0 && (
                    <>
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${(row.open / Math.max(analytics.total, 1)) * 100}%` }}
                        title={`${row.open} Open`}
                      />
                      <div
                        className="h-full bg-[#2563EB]"
                        style={{ width: `${(row.inProgress / Math.max(analytics.total, 1)) * 100}%` }}
                        title={`${row.inProgress} In Progress`}
                      />
                      <div
                        className="h-full bg-emerald-600"
                        style={{ width: `${(row.resolved / Math.max(analytics.total, 1)) * 100}%` }}
                        title={`${row.resolved} Resolved`}
                      />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" aria-hidden="true" /> Open
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#2563EB]" aria-hidden="true" /> In Progress
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" aria-hidden="true" /> Resolved
            </span>
          </div>
        </section>
      </div>

      <AdminAiDiagnosticsPanel />
    </div>
  );
}
