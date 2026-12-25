import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  ALL_TICKET_CATEGORIES,
  ALL_TICKET_STATUSES,
  MEDIAN_FRT_BASELINE_HOURS,
} from '../config/constants';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import {
  filterAdminQueueTickets,
  isQueueTicketPendingOrUnclassified,
  sortAdminQueueTickets,
  type QueueClassificationStatusFilter,
  type QueueClassificationSummary,
  type QueuePriorityFilter,
  type QueueReviewFilter,
  type QueueSortOption,
} from '../domain/adminQueue';
import {
  calculateDashboardMetrics,
  formatDurationHours,
  formatElapsedWaitingTime,
} from '../domain/metrics';
import type { Ticket, TicketCategory, TicketStatus } from '../types/models';
import { TicketStatusLabel } from '../components/shared/StatusText';
import { AdminViewTabs } from '../components/admin/AdminViewTabs';
import { PriorityBadge } from '../components/admin/PriorityBadge';

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function formatAiStatusLabel(summary?: QueueClassificationSummary | null): string {
  if (!summary) return 'Unclassified';
  switch (summary.classificationStatus) {
    case 'completed':
      return 'Classified';
    case 'overridden':
      return 'Overridden';
    case 'fallback':
      return 'Fallback';
    case 'failed':
      return 'Failed';
    case 'pending':
    default:
      return 'Pending';
  }
}

export function AdminDashboardPage() {
  const { session, isAdmin } = useAuth();
  const {
    tickets,
    loading,
    claimTicket,
    refreshTickets,
    pushToast,
    exportJson,
    exportCsv,
  } = useApp();

  const [classificationRows, setClassificationRows] = useState<QueueClassificationSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<TicketCategory | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'All'>('All');
  const [priorityFilter, setPriorityFilter] = useState<QueuePriorityFilter>('All');
  const [classificationStatusFilter, setClassificationStatusFilter] =
    useState<QueueClassificationStatusFilter>('All');
  const [reviewFilter, setReviewFilter] = useState<QueueReviewFilter>('All');
  const [sortBy, setSortBy] = useState<QueueSortOption>('priority');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [claimingId, setClaimingId] = useState<string | null>(null);

  // Batch read-only classification metadata from DB — ZERO Gemini calls when loading queue.
  const loadQueueClassifications = useCallback(async () => {
    const token = session?.access_token;
    if (!token || !isAdmin) return;
    try {
      const res = await fetch('/api/admin/ai/classifications', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        migrationPending: boolean;
        items?: QueueClassificationSummary[];
      };
      if (Array.isArray(data.items)) {
        setClassificationRows(data.items);
      }
    } catch {
      // Non-fatal: queue still loads cleanly with Pending badges
    }
  }, [isAdmin, session?.access_token]);

  useEffect(() => {
    void loadQueueClassifications();
  }, [loadQueueClassifications, tickets.length]);

  const classificationMap = useMemo(() => {
    const map = new Map<string, QueueClassificationSummary>();
    for (const row of classificationRows) {
      map.set(row.ticketId, row);
    }
    return map;
  }, [classificationRows]);

  const metrics = useMemo(() => calculateDashboardMetrics(tickets), [tickets]);

  const pendingOrUnclassifiedCount = useMemo(() => {
    let count = 0;
    for (const ticket of tickets) {
      if (ticket.status === 'Resolved') continue;
      if (isQueueTicketPendingOrUnclassified(classificationMap.get(ticket.id))) {
        count += 1;
      }
    }
    return count;
  }, [classificationMap, tickets]);

  const filteredTickets = useMemo(() => {
    const filtered = filterAdminQueueTickets(tickets, classificationMap, {
      searchQuery,
      categoryFilter,
      statusFilter,
      priorityFilter,
      classificationStatusFilter,
      reviewFilter,
    });
    return sortAdminQueueTickets(filtered, classificationMap, sortBy);
  }, [
    categoryFilter,
    classificationMap,
    classificationStatusFilter,
    priorityFilter,
    reviewFilter,
    searchQuery,
    sortBy,
    statusFilter,
    tickets,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedTickets = filteredTickets.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasFilters = Boolean(
    searchQuery.trim() ||
      categoryFilter !== 'All' ||
      statusFilter !== 'All' ||
      priorityFilter !== 'All' ||
      classificationStatusFilter !== 'All' ||
      reviewFilter !== 'All'
  );

  const clearFilters = () => {
    setSearchQuery('');
    setCategoryFilter('All');
    setStatusFilter('All');
    setPriorityFilter('All');
    setClassificationStatusFilter('All');
    setReviewFilter('All');
    setSortBy('priority');
    setPage(1);
  };

  const handleRefreshAll = async () => {
    await Promise.all([refreshTickets(), loadQueueClassifications()]);
  };

  const handleQuickClaim = async (ticket: Ticket) => {
    setClaimingId(ticket.id);
    const result = await claimTicket(ticket.id, ticket.version);
    setClaimingId(null);

    if (result.ok) {
      pushToast({
        tone: 'success',
        title: `Moved ${ticket.id} to In Progress`,
        description: 'Ready for your response.',
      });
    } else {
      void handleRefreshAll();
      pushToast({
        tone: result.error.code === 'VERSION_CONFLICT' ? 'warning' : 'error',
        title: result.error.code === 'VERSION_CONFLICT' ? 'Update conflict' : 'Could not claim ticket',
        description: result.error.message,
      });
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-5 border-b border-slate-200 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0B1F3A] sm:text-3xl">
            Admin Ticket Queue
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Prioritized by urgency (P0–P3) with oldest unresolved tickets surfaced first.
          </p>
          <div className="mt-4">
            <AdminViewTabs />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => downloadFile(exportCsv(), 'orbit-retail-tickets.csv', 'text/csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => downloadFile(exportJson(), 'orbit-retail-tickets.json', 'application/json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <section aria-label="Queue metrics" className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total Tickets', value: loading ? '—' : String(metrics.total), sub: 'All accounts', tone: 'text-[#0B1F3A]' },
          { label: 'Open Tickets', value: loading ? '—' : String(metrics.open), sub: 'Awaiting review', tone: 'text-amber-700' },
          { label: 'In Progress', value: loading ? '—' : String(metrics.inProgress), sub: 'Active threads', tone: 'text-blue-700' },
          { label: 'Resolved Tickets', value: loading ? '—' : String(metrics.resolved), sub: 'Completed', tone: 'text-emerald-700' },
          {
            label: 'Pending AI',
            value: loading ? '—' : String(pendingOrUnclassifiedCount),
            sub: 'Unclassified open',
            tone: pendingOrUnclassifiedCount > 0 ? 'text-orange-700' : 'text-slate-700',
          },
          {
            label: 'Median First Response',
            value: loading ? '—' : formatDurationHours(metrics.medianFirstResponseHours),
            sub: `vs ${MEDIAN_FRT_BASELINE_HOURS}h manual`,
            tone: 'text-[#2563EB]',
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

      {/* Filter Toolbar */}
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
          <div className="relative md:col-span-2 lg:col-span-2">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search Ticket ID, customer, Order ID, subject"
              aria-label="Search tickets"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-[#0B1F3A] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
            />
          </div>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value as QueuePriorityFilter);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
          >
            <option value="All">All Priorities</option>
            <option value="P0">P0 — Critical</option>
            <option value="P1">P1 — High</option>
            <option value="P2">P2 — Medium</option>
            <option value="P3">P3 — Low</option>
            <option value="Pending">Pending / Unclassified</option>
          </select>

          <select
            aria-label="Filter by classification status"
            value={classificationStatusFilter}
            onChange={(e) => {
              setClassificationStatusFilter(e.target.value as QueueClassificationStatusFilter);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
          >
            <option value="All">All AI Statuses</option>
            <option value="completed">Classified</option>
            <option value="overridden">Overridden</option>
            <option value="pending">Pending</option>
            <option value="Unclassified">Unclassified</option>
            <option value="fallback">Fallback</option>
            <option value="failed">Failed</option>
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as TicketCategory | 'All');
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
          >
            <option value="All">All Categories</option>
            {ALL_TICKET_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as TicketStatus | 'All');
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
          >
            <option value="All">All Statuses</option>
            {ALL_TICKET_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="tabular-nums">
              Showing <strong className="text-[#0B1F3A]">{filteredTickets.length}</strong> of{' '}
              <strong className="text-[#0B1F3A]">{tickets.length}</strong> tickets
            </span>

            <select
              aria-label="Filter by human review requirement"
              value={reviewFilter}
              onChange={(e) => {
                setReviewFilter(e.target.value as QueueReviewFilter);
                setPage(1);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="All">Review: All</option>
              <option value="required">Review Required</option>
              <option value="not_required">No Review Flag</option>
            </select>

            <button
              type="button"
              onClick={() => {
                setPriorityFilter(priorityFilter === 'Pending' ? 'All' : 'Pending');
                setPage(1);
              }}
              className={`rounded-md border px-2.5 py-1 font-semibold tabular-nums transition-colors ${
                priorityFilter === 'Pending'
                  ? 'border-orange-300 bg-orange-50 text-orange-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Pending / Unclassified ({pendingOrUnclassifiedCount})
            </button>

            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="font-semibold text-[#2563EB] hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="sort-select" className="text-slate-500">
              Sort
            </label>
            <select
              id="sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as QueueSortOption)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="priority">Priority (P0–P3, Oldest First)</option>
              <option value="oldest">Oldest First (SLA Priority)</option>
              <option value="newest">Newest First</option>
              <option value="updated">Recently Updated</option>
              <option value="status">Status Priority</option>
            </select>
          </div>
        </div>
      </section>

      {/* Desktop Table */}
      <section className="mt-6 hidden overflow-hidden rounded-xl border border-slate-200 bg-white lg:block">
        {loading ? (
          <div className="p-8 space-y-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : pagedTickets.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-base font-semibold text-[#0B1F3A]">
              {tickets.length === 0 ? 'No customer tickets yet' : 'No tickets match your criteria'}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {tickets.length === 0
                ? 'Tickets submitted by signed-in customers will appear here automatically.'
                : 'Adjust your search terms or clear active filters to view all tickets.'}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-4 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">Priority</th>
                  <th className="px-4 py-3 whitespace-nowrap">Ticket</th>
                  <th className="px-4 py-3 whitespace-nowrap">Customer</th>
                  <th className="px-4 py-3 whitespace-nowrap">Category</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 whitespace-nowrap">AI Status</th>
                  <th className="px-4 py-3 whitespace-nowrap">Waiting</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedTickets.map((ticket) => {
                  const canQuickClaim = ticket.status === 'Open';
                  const summary = classificationMap.get(ticket.id) ?? null;
                  const effectivePriority =
                    summary?.adminOverridePriority ??
                    summary?.effectivePriority ??
                    summary?.aiPriority ??
                    null;
                  const waitingTime = formatElapsedWaitingTime(
                    ticket.createdAt,
                    ticket.status === 'Resolved' ? ticket.resolvedAt : null
                  );
                  return (
                    <tr key={ticket.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <PriorityBadge priority={effectivePriority} />
                          {summary?.reviewRequired && (
                            <span
                              title="Human review required"
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-700"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                              <span className="sr-only">Review required</span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-[240px]">
                        <Link
                          to={`/admin/tickets/${encodeURIComponent(ticket.id)}`}
                          className="font-mono text-xs font-semibold text-[#2563EB] hover:underline tabular-nums"
                        >
                          {ticket.id}
                        </Link>
                        <div className="truncate text-xs text-slate-600">{ticket.subject}</div>
                      </td>
                      <td className="px-4 py-3 max-w-[180px]">
                        <div className="truncate text-[#0B1F3A] font-medium">{ticket.customerName}</div>
                        <div className="truncate text-xs text-slate-500">{ticket.customerEmail}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        {summary?.adminOverrideCategory ?? ticket.category}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <TicketStatusLabel status={ticket.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {formatAiStatusLabel(summary)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                          {waitingTime}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {canQuickClaim && (
                            <button
                              type="button"
                              onClick={() => void handleQuickClaim(ticket)}
                              disabled={claimingId === ticket.id}
                              className="rounded-md border border-[#2563EB] px-2.5 py-1 text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF] disabled:opacity-50"
                            >
                              {claimingId === ticket.id ? 'Starting…' : 'Start Review'}
                            </button>
                          )}
                          <Link
                            to={`/admin/tickets/${encodeURIComponent(ticket.id)}`}
                            className="rounded-md bg-[#0B1F3A] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#102B52]"
                          >
                            {ticket.status === 'Resolved' ? 'View' : 'Open'}
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Mobile / Tablet Card List */}
      <section className="mt-6 space-y-3 lg:hidden">
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : pagedTickets.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#0B1F3A]">
              {tickets.length === 0 ? 'No customer tickets yet' : 'No tickets match your filters'}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-3 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          pagedTickets.map((ticket) => {
            const canQuickClaim = ticket.status === 'Open';
            const summary = classificationMap.get(ticket.id) ?? null;
            const effectivePriority =
              summary?.adminOverridePriority ??
              summary?.effectivePriority ??
              summary?.aiPriority ??
              null;
            const waitingTime = formatElapsedWaitingTime(
              ticket.createdAt,
              ticket.status === 'Resolved' ? ticket.resolvedAt : null
            );
            return (
              <div key={ticket.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <PriorityBadge priority={effectivePriority} />
                      <span className="font-mono text-xs font-semibold text-[#2563EB] tabular-nums">
                        {ticket.id}
                      </span>
                      {summary?.reviewRequired && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          Review
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-semibold text-[#0B1F3A] truncate">
                      {ticket.subject}
                    </p>
                  </div>
                  <TicketStatusLabel status={ticket.status} />
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  {ticket.customerName} · {summary?.adminOverrideCategory ?? ticket.category} ·{' '}
                  {formatAiStatusLabel(summary)}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  Waiting {waitingTime}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  {canQuickClaim && (
                    <button
                      type="button"
                      onClick={() => void handleQuickClaim(ticket)}
                      disabled={claimingId === ticket.id}
                      className="rounded-lg border border-[#2563EB] px-3 py-1.5 text-xs font-semibold text-[#2563EB]"
                    >
                      Start Review
                    </button>
                  )}
                  <Link
                    to={`/admin/tickets/${encodeURIComponent(ticket.id)}`}
                    className="rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    {ticket.status === 'Resolved' ? 'View Details' : 'Open Ticket'}
                  </Link>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-4 text-xs text-slate-600">
          <span className="tabular-nums">
            Page <strong className="text-[#0B1F3A]">{safePage}</strong> of{' '}
            <strong className="text-[#0B1F3A]">{totalPages}</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
