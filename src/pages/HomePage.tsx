import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { ALL_TICKET_CATEGORIES, CATEGORY_META } from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { formatRelativeAge } from '../domain/metrics';
import { CategoryIcon } from '../components/shared/CategoryIcon';
import { TicketStatusLabel } from '../components/shared/StatusText';

export function HomePage() {
  const { isAuthenticated, isAdmin, profile } = useAuth();
  const { tickets, loading } = useApp();
  const navigate = useNavigate();
  const [trackId, setTrackId] = useState('');
  const [trackError, setTrackError] = useState('');

  const summary = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let resolved = 0;
    for (const t of tickets) {
      if (t.status === 'Open') open += 1;
      else if (t.status === 'In Progress') inProgress += 1;
      else resolved += 1;
    }
    return { total: tickets.length, open, inProgress, resolved };
  }, [tickets]);

  const recentTickets = tickets.slice(0, 4);

  const handleTrackSubmit = (event: FormEvent) => {
    event.preventDefault();
    const normalized = trackId.trim().toUpperCase();
    if (!normalized) {
      setTrackError('Enter a ticket ID such as ORB-2026-00001.');
      return;
    }
    setTrackError('');
    navigate(
      isAdmin
        ? `/admin/tickets/${encodeURIComponent(normalized)}`
        : `/tickets/${encodeURIComponent(normalized)}`
    );
  };

  return (
    <div>
      {/* Hero Section */}
      <section className="bg-[#0B1F3A] text-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="max-w-3xl">
            <h1 className="text-3xl font-bold tracking-tight sm:text-5xl [text-wrap:balance]">
              How can we help you today?
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-slate-300">
              {isAuthenticated
                ? isAdmin
                  ? 'Manage incoming customer requests, respond to open threads, and monitor SLA health across Orbit Retail.'
                  : 'Submit a support ticket, check order and refund progress, and send follow-up replies directly to the Orbit Retail support team.'
                : 'Sign in or create an account to raise support tickets, check order and refund progress, and view replies strictly inside your private ticket history.'}
            </p>

            {/* Primary CTAs */}
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {isAuthenticated ? (
                isAdmin ? (
                  <>
                    <Link
                      to="/admin"
                      className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      <span>Open Ticket Queue</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/admin/overview"
                      className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/15 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      Business Overview
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      to="/tickets/new"
                      className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      <span>Raise a Ticket</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/my-tickets"
                      className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/15 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      My Tickets
                    </Link>
                  </>
                )
              ) : (
                <>
                  <Link
                    to="/signup"
                    className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    <span>Create Account</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/15 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    Sign In
                  </Link>
                </>
              )}
            </div>

            {/* Track Ticket Search */}
            <form onSubmit={handleTrackSubmit} className="mt-8 max-w-xl" noValidate>
              <label htmlFor="track-ticket-input" className="block text-sm font-medium text-slate-200">
                Track a ticket by ID
              </label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="track-ticket-input"
                    type="text"
                    value={trackId}
                    onChange={(e) => {
                      setTrackId(e.target.value);
                      if (trackError) setTrackError('');
                    }}
                    placeholder="e.g. ORB-2026-00001"
                    aria-invalid={Boolean(trackError)}
                    className="w-full rounded-lg border border-white/20 bg-white py-2.5 pl-10 pr-4 font-mono text-sm text-[#0B1F3A] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#0B1F3A] hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  Track Ticket
                </button>
              </div>
              {trackError && (
                <p role="alert" className="mt-2 text-xs font-medium text-amber-300">
                  {trackError}
                </p>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* Ticket Status Summary (for signed-in users) */}
      {isAuthenticated && (
        <section className="mx-auto max-w-7xl px-4 -mt-6 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 shadow-sm lg:grid-cols-4">
            {[
              { label: isAdmin ? 'Total Tickets' : 'Your Tickets', value: summary.total, tone: 'text-[#0B1F3A]' },
              { label: 'Open', value: summary.open, tone: 'text-amber-700' },
              { label: 'In Progress', value: summary.inProgress, tone: 'text-blue-700' },
              { label: 'Resolved', value: summary.resolved, tone: 'text-emerald-700' },
            ].map((item) => (
              <div key={item.label} className="bg-white px-6 py-5">
                <p className="text-xs font-medium text-slate-500">{item.label}</p>
                <p className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${item.tone}`}>
                  {loading ? '—' : item.value}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Support Categories */}
      <section id="categories" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-[#0B1F3A]">
              Browse by Support Category
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Select a topic below to open a pre-configured ticket form.
            </p>
          </div>
          <Link
            to="/tickets/new"
            className="text-sm font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
          >
            Open full ticket form →
          </Link>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ALL_TICKET_CATEGORIES.map((category) => {
            const meta = CATEGORY_META[category];
            return (
              <Link
                key={category}
                to={`/tickets/new?category=${encodeURIComponent(category)}`}
                className="group flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-[#2563EB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
                  <CategoryIcon category={category} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#0B1F3A] group-hover:text-[#2563EB] transition-colors">
                    {category}
                  </h3>
                  <p className="mt-1 text-sm leading-5 text-slate-600">{meta.shortDescription}</p>
                  <p className="mt-2 text-xs text-slate-500">
                    {meta.orderRequired ? 'Order ID required' : 'No order ID required'}
                    {meta.refundRelevant ? ' · Shows refund status' : ''}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Recent Tickets or Sign-In Prompt */}
      <section className="mx-auto max-w-7xl px-4 pb-8 sm:px-6 lg:px-8">
        {isAuthenticated ? (
          <>
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold tracking-tight text-[#0B1F3A]">Recent Tickets</h2>
                <p className="mt-1 text-sm text-slate-600">
                  {isAdmin
                    ? 'Latest customer tickets across Orbit Retail.'
                    : `Private tickets linked to ${profile?.email ?? 'your account'}.`}
                </p>
              </div>
              <Link
                to={isAdmin ? '/admin' : '/my-tickets'}
                className="text-sm font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                View all →
              </Link>
            </div>

            <div className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white">
              {recentTickets.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-[#0B1F3A]">No tickets yet</p>
                  <p className="mt-1 text-sm text-slate-600">
                    {isAdmin
                      ? 'Customer tickets will appear here as soon as they are submitted.'
                      : 'Raise a ticket anytime and track updates from any device.'}
                  </p>
                  {!isAdmin && (
                    <Link
                      to="/tickets/new"
                      className="mt-5 inline-flex items-center rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
                    >
                      Raise a Ticket
                    </Link>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {recentTickets.map((ticket) => (
                    <Link
                      key={ticket.id}
                      to={
                        isAdmin
                          ? `/admin/tickets/${encodeURIComponent(ticket.id)}`
                          : `/tickets/${encodeURIComponent(ticket.id)}`
                      }
                      className="flex flex-col gap-3 px-6 py-4 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                          <span className="font-mono font-medium text-[#2563EB] tabular-nums">
                            {ticket.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{ticket.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{ticket.orderId}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatRelativeAge(ticket.updatedAt)}</span>
                        </div>
                        <p className="mt-1 truncate text-sm font-semibold text-[#0B1F3A]">
                          {ticket.subject}
                        </p>
                      </div>
                      <TicketStatusLabel status={ticket.status} />
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
            <h2 className="text-xl font-semibold text-[#0B1F3A]">
              Track every request securely in one place
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">
              Your tickets, order lookups, and follow-up conversations are stored in your private Orbit Retail account and synced across devices.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                to="/signup"
                className="rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Create Account
              </Link>
              <Link
                to="/login"
                className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
              >
                Sign In
              </Link>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
