import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ArrowRight, RefreshCw } from 'lucide-react';
import { ALL_TICKET_STATUSES } from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { formatDateTime } from '../domain/metrics';
import type { TicketStatus } from '../types/models';
import { TicketStatusLabel } from '../components/shared/StatusText';

export function MyTicketsPage() {
  const { profile, user } = useAuth();
  const { tickets, loading, refreshTickets } = useApp();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<TicketStatus | 'All'>('All');

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'All' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.orderId.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, statusFilter, tickets]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0B1F3A] sm:text-3xl">
            My Tickets
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Private support history for{' '}
            <span className="font-medium text-[#0B1F3A]">{profile?.email || user?.email}</span>.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void refreshTickets()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <Link
            to="/tickets/new"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
          >
            <span>Raise a Ticket</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Ticket ID, Order ID, or subject"
            aria-label="Search tickets"
            className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm text-[#0B1F3A] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(['All', ...ALL_TICKET_STATUSES] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === status
                  ? 'bg-white text-[#0B1F3A] shadow-sm'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="p-8 space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-base font-semibold text-[#0B1F3A]">No matching tickets found</p>
            <p className="mt-1.5 text-sm text-slate-600">
              {tickets.length === 0
                ? 'Submit your first support ticket to track progress here.'
                : 'Try clearing your search or status filter.'}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              {(searchQuery || statusFilter !== 'All') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('All');
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
                >
                  Clear filters
                </button>
              )}
              <Link
                to="/tickets/new"
                className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Raise a Ticket
              </Link>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredTickets.map((ticket) => (
              <Link
                key={ticket.id}
                to={`/tickets/${encodeURIComponent(ticket.id)}`}
                className="flex flex-col gap-3 px-6 py-5 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-[#2563EB] tabular-nums">
                      {ticket.id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{ticket.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{ticket.orderId}</span>
                    {ticket.refundStatus && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Refund: {ticket.refundStatus}</span>
                      </>
                    )}
                  </div>
                  <p className="mt-1.5 text-base font-semibold text-[#0B1F3A]">{ticket.subject}</p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    Updated {formatDateTime(ticket.updatedAt)} · {ticket.messages.length}{' '}
                    {ticket.messages.length === 1 ? 'message' : 'messages'}
                  </p>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <TicketStatusLabel status={ticket.status} />
                  <ArrowRight className="hidden h-4 w-4 text-slate-400 sm:block" aria-hidden="true" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
