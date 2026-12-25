import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  Send,
  UserCheck,
} from 'lucide-react';
import { CATEGORY_META, FIELD_LIMITS } from '../config/constants';
import { useApp } from '../context/AppContext';
import { formatDateTime } from '../domain/metrics';
import { validateReplyBody } from '../domain/validation';
import { readReplyDraft, saveReplyDraft } from '../storage/draftStorage';
import type { Ticket } from '../types/models';
import { AdminAiClassificationCard } from '../components/admin/AdminAiClassificationCard';
import { OrderSummaryPanel } from '../components/shared/OrderSummaryPanel';
import { TicketStatusLabel } from '../components/shared/StatusText';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';

export function AdminTicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const {
    tickets,
    claimTicket,
    replyToTicket,
    resolveTicket,
    refreshTickets,
    pushToast,
    fetchTicketById,
  } = useApp();

  const decodedId = id ? decodeURIComponent(id) : '';
  const liveFromContext = useMemo(
    () => tickets.find((t) => t.id.toUpperCase() === decodedId.toUpperCase()) ?? null,
    [decodedId, tickets]
  );

  const [fetchedTicket, setFetchedTicket] = useState<Ticket | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyError, setReplyError] = useState('');
  const [busyAction, setBusyAction] = useState<'claim' | 'reply' | 'resolve' | null>(null);
  const [conflictTicket, setConflictTicket] = useState<Ticket | null>(null);
  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false);

  const liveTicket = liveFromContext ?? fetchedTicket;

  // Direct fetch when opening ticket detail via URL reload
  useEffect(() => {
    if (liveFromContext || !decodedId) {
      setFetchError(null);
      return;
    }

    let cancelled = false;
    setFetching(true);
    void fetchTicketById(decodedId).then((res) => {
      if (cancelled) return;
      setFetching(false);
      if (res.ok) {
        setFetchedTicket(res.data);
        setFetchError(null);
      } else {
        setFetchedTicket(null);
        setFetchError(res.error.message);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [decodedId, fetchTicketById, liveFromContext]);

  // Initialize draft & loaded version once when opening a ticket
  useEffect(() => {
    if (!liveTicket) return;
    if (loadedVersion === null) {
      setLoadedVersion(liveTicket.version);
      const savedDraft = readReplyDraft(`admin:${liveTicket.id}`);
      if (savedDraft) setReplyBody(savedDraft);
    }
  }, [liveTicket, loadedVersion]);

  // Autosave reply draft (debounced)
  useEffect(() => {
    if (!liveTicket || liveTicket.status === 'Resolved') return;
    const timer = window.setTimeout(() => {
      saveReplyDraft(`admin:${liveTicket.id}`, replyBody);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [liveTicket, replyBody]);

  if (fetching && !liveTicket) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12">
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      </div>
    );
  }

  if (!liveTicket) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <h1 className="text-xl font-bold text-[#0B1F3A]">Ticket not found</h1>
          <p className="mt-2 text-sm text-slate-600">
            {fetchError ?? `Ticket "${decodedId}" was not found in the database.`}
          </p>
          <Link
            to="/admin"
            className="mt-6 inline-flex rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
          >
            Back to Queue
          </Link>
        </div>
      </div>
    );
  }

  const effectiveExpectedVersion = loadedVersion ?? liveTicket.version;
  const isStale = loadedVersion !== null && liveTicket.version !== loadedVersion;
  const showRefund =
    CATEGORY_META[liveTicket.category].refundRelevant || Boolean(liveTicket.refundStatus);
  const isResolved = liveTicket.status === 'Resolved';

  const handleSyncLatest = async () => {
    await refreshTickets();
    const res = await fetchTicketById(liveTicket.id);
    if (res.ok) {
      setFetchedTicket(res.data);
      setLoadedVersion(res.data.version);
      setConflictTicket(null);
      pushToast({ tone: 'info', title: 'Synced to latest version' });
    }
  };

  const handleClaim = async () => {
    setBusyAction('claim');
    setReplyError('');
    const result = await claimTicket(liveTicket.id, effectiveExpectedVersion);
    setBusyAction(null);

    if (result.ok) {
      setFetchedTicket(result.data);
      setLoadedVersion(result.data.version);
      setConflictTicket(null);
      pushToast({
        tone: 'success',
        title: 'Moved to In Progress',
        description: `${result.data.id} is ready for your response.`,
      });
      return;
    }

    if (result.error.code === 'VERSION_CONFLICT' && result.error.conflictTicket) {
      setConflictTicket(result.error.conflictTicket);
      setFetchedTicket(result.error.conflictTicket);
      void refreshTickets();
    } else {
      pushToast({ tone: 'error', title: 'Cannot claim ticket', description: result.error.message });
    }
  };

  const handleReply = async () => {
    const check = validateReplyBody(replyBody);
    if (!check.valid) {
      setReplyError(check.error ?? 'Response cannot be empty.');
      return;
    }
    setReplyError('');
    setBusyAction('reply');
    const result = await replyToTicket(liveTicket.id, replyBody, effectiveExpectedVersion);
    setBusyAction(null);

    if (result.ok) {
      setFetchedTicket(result.data);
      setLoadedVersion(result.data.version);
      setReplyBody('');
      saveReplyDraft(`admin:${liveTicket.id}`, '');
      setConflictTicket(null);
      pushToast({
        tone: 'success',
        title: 'Reply sent',
        description: 'Customer can now view your response.',
      });
      return;
    }

    if (result.error.code === 'VERSION_CONFLICT' && result.error.conflictTicket) {
      setConflictTicket(result.error.conflictTicket);
      setFetchedTicket(result.error.conflictTicket);
      void refreshTickets();
      return;
    }
    setReplyError(result.error.message);
  };

  const handleResolveConfirmed = async () => {
    setConfirmResolveOpen(false);
    const check = validateReplyBody(replyBody);
    if (!check.valid) {
      setReplyError('Provide a resolution response before marking the ticket resolved.');
      return;
    }
    setReplyError('');
    setBusyAction('resolve');
    const result = await resolveTicket(liveTicket.id, replyBody, effectiveExpectedVersion);
    setBusyAction(null);

    if (result.ok) {
      setFetchedTicket(result.data);
      setLoadedVersion(result.data.version);
      setReplyBody('');
      saveReplyDraft(`admin:${liveTicket.id}`, '');
      setConflictTicket(null);
      pushToast({
        tone: 'success',
        title: 'Ticket resolved',
        description: `${result.data.id} is now marked Resolved.`,
      });
      return;
    }

    if (result.error.code === 'VERSION_CONFLICT' && result.error.conflictTicket) {
      setConflictTicket(result.error.conflictTicket);
      setFetchedTicket(result.error.conflictTicket);
      void refreshTickets();
      return;
    }
    setReplyError(result.error.message);
  };

  const requestResolve = () => {
    const check = validateReplyBody(replyBody);
    if (!check.valid) {
      setReplyError('Provide a resolution response before marking the ticket resolved.');
      return;
    }
    setReplyError('');
    setConfirmResolveOpen(true);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Link
          to="/admin"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#0B1F3A]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Queue</span>
        </Link>

        <button
          type="button"
          onClick={() => void handleSyncLatest()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sync Latest</span>
        </button>
      </div>

      {/* Stale / Conflict Warning Banner */}
      {(isStale || conflictTicket) && (
        <div
          role="alert"
          className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">This ticket was updated elsewhere</p>
              <p className="mt-0.5 text-xs text-amber-900">
                Latest version is <span className="font-mono">v{liveTicket.version}</span>
                {replyBody.trim() ? '. Your typed draft is preserved below.' : '.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSyncLatest()}
            className="rounded-lg bg-amber-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-900 whitespace-nowrap shrink-0"
          >
            Load Latest Version
          </button>
        </div>
      )}

      {/* Header Card */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span className="font-mono font-semibold text-[#2563EB] tabular-nums">
                {liveTicket.id}
              </span>
              <span aria-hidden="true">·</span>
              <span>{liveTicket.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">v{liveTicket.version}</span>
              <span aria-hidden="true">·</span>
              <span>
                Customer: <strong className="text-[#0B1F3A]">{liveTicket.customerName}</strong> (
                {liveTicket.customerEmail})
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#0B1F3A]">
              {liveTicket.subject}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <TicketStatusLabel status={liveTicket.status} />
            {liveTicket.status === 'Open' && (
              <button
                type="button"
                onClick={() => void handleClaim()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60 whitespace-nowrap"
              >
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                <span>{busyAction === 'claim' ? 'Starting…' : 'Start Review'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3 lg:items-start">
        <div className="lg:col-span-2 space-y-6">
          {/* Conversation History */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-[#0B1F3A]">Conversation History</h2>
            <div className="mt-5 space-y-5 divide-y divide-slate-100">
              {liveTicket.messages.map((msg, idx) => (
                <article key={msg.id} className={idx === 0 ? '' : 'pt-5'}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-semibold text-[#0B1F3A]">{msg.authorName}</span>
                      <span
                        className={`text-xs ${
                          msg.authorRole === 'agent' ? 'text-[#2563EB] font-medium' : 'text-slate-500'
                        }`}
                      >
                        {msg.authorRole === 'agent' ? 'Admin' : 'Customer'}
                      </span>
                    </div>
                    <time className="font-mono text-xs text-slate-500 tabular-nums">
                      {formatDateTime(msg.createdAt)}
                    </time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700 break-words">
                    {msg.body}
                  </p>
                </article>
              ))}
            </div>
          </section>

          {/* Reply & Resolve Composer */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-[#0B1F3A]">
              {isResolved ? 'Resolution Summary' : 'Respond to Customer'}
            </h2>

            {isResolved ? (
              <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Ticket already resolved</p>
                  <p className="mt-1 text-xs text-emerald-800 tabular-nums">
                    Resolved on {formatDateTime(liveTicket.resolvedAt)}. Resolved tickets are read-only for both admin and customer.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <label htmlFor="admin-reply" className="block text-sm font-medium text-[#0B1F3A]">
                  Customer-visible response
                </label>
                <textarea
                  id="admin-reply"
                  rows={5}
                  value={replyBody}
                  onChange={(e) => {
                    setReplyBody(e.target.value);
                    if (replyError) setReplyError('');
                  }}
                  maxLength={FIELD_LIMITS.replyMax}
                  aria-invalid={Boolean(replyError)}
                  placeholder="Write a clear update or resolution response for the customer…"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm leading-6 text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
                />
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div>
                    {replyError && (
                      <p role="alert" className="text-xs font-medium text-red-700">
                        {replyError}
                      </p>
                    )}
                  </div>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {replyBody.length}/{FIELD_LIMITS.replyMax}
                  </span>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <p className="text-xs text-slate-500">
                    Responding as <strong className="text-[#0B1F3A]">Orbit Retail Support</strong>
                    {liveTicket.status === 'Open' ? ' (first reply moves ticket to In Progress)' : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleReply()}
                      disabled={busyAction !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>{busyAction === 'reply' ? 'Sending…' : 'Send Reply'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={requestResolve}
                      disabled={busyAction !== null || liveTicket.status !== 'In Progress'}
                      title={
                        liveTicket.status === 'Open'
                          ? 'Start review or send a reply first to move this ticket to In Progress.'
                          : undefined
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>{busyAction === 'resolve' ? 'Resolving…' : 'Resolve Ticket'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Activity History */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-[#0B1F3A]">Activity History</h2>
            <ol className="mt-4 space-y-3 divide-y divide-slate-100 text-xs">
              {liveTicket.activityHistory.map((evt, idx) => (
                <li
                  key={evt.id}
                  className={
                    idx === 0
                      ? 'flex items-baseline justify-between gap-4'
                      : 'flex items-baseline justify-between gap-4 pt-3'
                  }
                >
                  <span className="text-slate-700">
                    <strong className="text-[#0B1F3A]">{evt.summary}</strong>
                    {evt.fromStatus && evt.toStatus && evt.fromStatus !== evt.toStatus
                      ? ` (${evt.fromStatus} → ${evt.toStatus})`
                      : ''}
                  </span>
                  <time className="font-mono text-slate-500 whitespace-nowrap tabular-nums">
                    {formatDateTime(evt.timestamp)}
                  </time>
                </li>
              ))}
            </ol>
          </section>
        </div>

        {/* Right Context Rail */}
        <aside className="space-y-5">
          <AdminAiClassificationCard ticketId={liveTicket.id} />

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-[#0B1F3A]">Record Metadata</h2>
            <dl className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Created</dt>
                <dd className="font-mono text-[#0B1F3A] tabular-nums">
                  {formatDateTime(liveTicket.createdAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Last Updated</dt>
                <dd className="font-mono text-[#0B1F3A] tabular-nums">
                  {formatDateTime(liveTicket.updatedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">First Response</dt>
                <dd className="font-mono text-[#0B1F3A] tabular-nums">
                  {formatDateTime(liveTicket.firstResponseAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Resolved At</dt>
                <dd className="font-mono text-[#0B1F3A] tabular-nums">
                  {formatDateTime(liveTicket.resolvedAt)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Record Version</dt>
                <dd className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
                  v{liveTicket.version}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Customer Ref</dt>
                <dd className="font-mono text-slate-700 truncate max-w-[150px]">
                  {liveTicket.customerId}
                </dd>
              </div>
            </dl>
          </div>

          <OrderSummaryPanel
            orderId={liveTicket.orderId}
            orderDetails={liveTicket.orderDetails}
            showRefund={showRefund}
            refundStatusOverride={liveTicket.refundStatus}
          />
        </aside>
      </div>

      <ConfirmDialog
        open={confirmResolveOpen}
        title="Resolve this ticket?"
        description="Your response will be sent to the customer and this ticket will become Resolved (read-only for everyone)."
        confirmLabel="Resolve Ticket"
        onConfirm={() => void handleResolveConfirmed()}
        onCancel={() => setConfirmResolveOpen(false)}
      />
    </div>
  );
}
