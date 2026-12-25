import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  RefreshCw,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  ALL_TICKET_CATEGORIES,
  ALL_TICKET_STATUSES,
  MEDIAN_FRT_BASELINE_HOURS,
  STATUS_PRIORITY_ORDER,
} from '../config/constants';
import { useApp } from '../context/AppContext';
import {
  calculateDashboardMetrics,
  formatDurationHours,
  formatShortDate,
} from '../domain/metrics';
import type { Ticket, TicketCategory, TicketStatus } from '../types/models';
import { TicketStatusLabel } from '../components/shared/StatusText';
import { AdminViewTabs } from '../components/admin/AdminViewTabs';

type SortOption = 'newest' | 'oldest' | 'updated' | 'status';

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

export function AdminDashboardPage() {
  const {
    tickets,
    loading,
    claimTicket,
    refreshTickets,
    pushToast,
    exportJson,
    exportCsv,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<TicketCategory | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'All'>('All');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [claimingId, setClaimingId] = useState<string | null>(null);

  const metrics = useMemo(() => calculateDashboardMetrics(tickets), [tickets]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = tickets.filter((ticket) => {
      if (categoryFilter !== 'All' && ticket.category !== categoryFilter) return false;
      if (statusFilter !== 'All' && ticket.status !== statusFilter) return false;
      if (q) {
        const haystack = [
          ticket.id,
          ticket.customerName,
          ticket.customerEmail,
          ticket.orderId,
          ticket.subject,
          ticket.category,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'oldest') return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (sortBy === 'updated') return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      if (sortBy === 'status') {
        const delta = STATUS_PRIORITY_ORDER[a.status] - STATUS_PRIORITY_ORDER[b.status];
        return delta !== 0 ? delta : Date.parse(a.createdAt) - Date.parse(b.createdAt);
      }
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
    return sorted;
  }, [categoryFilter, searchQuery, sortBy, statusFilter, tickets]);

  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedTickets = filteredTickets.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasFilters = Boolean(
    searchQuery.trim() || categoryFilter !== 'All' || statusFilter !== 'All'
  );

  const clearFilters = () => {
    setSearchQuery('');
    setCategoryFilter('All');
    setStatusFilter('All');
    setSortBy('newest');
    setPage(1);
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
      void refreshTickets();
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
            Review, respond to, and resolve customer support tickets across Orbit Retail.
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
            onClick={() => void refreshTickets()}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 5 KPI Cards */}
      <section aria-label="Queue metrics" className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: 'Total Tickets', value: loading ? '—' : String(metrics.total), sub: 'All accounts', tone: 'text-[#0B1F3A]' },
          { label: 'Open Tickets', value: loading ? '—' : String(metrics.open), sub: 'Awaiting review', tone: 'text-amber-700' },
          { label: 'In Progress', value: loading ? '—' : String(metrics.inProgress), sub: 'Active threads', tone: 'text-blue-700' },
          { label: 'Resolved Tickets', value: loading ? '—' : String(metrics.resolved), sub: 'Completed', tone: 'text-emerald-700' },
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
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div className="relative lg:col-span-2">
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
              placeholder="Search Ticket ID, customer, email, Order ID, subject"
              aria-label="Search tickets"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-[#0B1F3A] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
            />
          </div>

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

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="tabular-nums">
              Showing <strong className="text-[#0B1F3A]">{filteredTickets.length}</strong> of{' '}
              <strong className="text-[#0B1F3A]">{tickets.length}</strong> tickets
            </span>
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
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First (SLA Priority)</option>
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
                  <th className="px-4 py-3 whitespace-nowrap">Ticket ID</th>
                  <th className="px-4 py-3 whitespace-nowrap">Customer</th>
                  <th className="px-4 py-3 whitespace-nowrap">Category</th>
                  <th className="px-4 py-3 whitespace-nowrap">Order ID</th>
                  <th className="px-4 py-3 whitespace-nowrap">Status</th>
                  <th className="px-4 py-3 whitespace-nowrap">Created</th>
                  <th className="px-4 py-3 whitespace-nowrap">Updated</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedTickets.map((ticket) => {
                  const canQuickClaim = ticket.status === 'Open';
                  return (
                    <tr key={ticket.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#2563EB] whitespace-nowrap tabular-nums">
                        <Link
                          to={`/admin/tickets/${encodeURIComponent(ticket.id)}`}
                          className="hover:underline"
                        >
                          {ticket.id}
                        </Link>
                      </td>
                      <td className="px-4 py-3 max-w-[200px]">
                        <div className="truncate text-[#0B1F3A] font-medium">{ticket.customerName}</div>
                        <div className="truncate text-xs text-slate-500">{ticket.customerEmail}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{ticket.category}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap tabular-nums">
                        {ticket.orderId}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <TicketStatusLabel status={ticket.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                        {formatShortDate(ticket.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                        {formatShortDate(ticket.updatedAt)}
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
            return (
              <div key={ticket.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-semibold text-[#2563EB] tabular-nums">
                      {ticket.id}
                    </span>
                    <p className="mt-1 text-sm font-semibold text-[#0B1F3A] truncate">
                      {ticket.subject}
                    </p>
                  </div>
                  <TicketStatusLabel status={ticket.status} />
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  {ticket.customerName} ({ticket.customerEmail}) · {ticket.category} ·{' '}
                  <span className="font-mono">{ticket.orderId}</span>
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Updated {formatShortDate(ticket.updatedAt)}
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
