import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, RefreshCw, Send } from 'lucide-react';
import { CATEGORY_META, FIELD_LIMITS } from '../config/constants';
import { useApp } from '../context/AppContext';
import { formatDateTime } from '../domain/metrics';
import { validateReplyBody } from '../domain/validation';
import { readReplyDraft, saveReplyDraft } from '../storage/draftStorage';
import type { Ticket } from '../types/models';
import { OrderSummaryPanel } from '../components/shared/OrderSummaryPanel';
import { TicketStatusLabel } from '../components/shared/StatusText';

export function CustomerTicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { tickets, refreshTickets, fetchTicketById, addCustomerReply, pushToast } = useApp();

  const decodedId = id ? decodeURIComponent(id) : '';
  const liveFromContext = useMemo(
    () => tickets.find((t) => t.id.toUpperCase() === decodedId.toUpperCase()) ?? null,
    [decodedId, tickets]
  );

  const [fetchedTicket, setFetchedTicket] = useState<Ticket | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [replyBody, setReplyBody] = useState('');
  const [replyError, setReplyError] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);

  const liveTicket = liveFromContext ?? fetchedTicket;

  // Fetch directly when opening a ticket URL before list finishes or on reload
  useEffect(() => {
    if (liveFromContext || !decodedId) {
      setFetchError(null);
      return;
    }

    let cancelled = false;
    setFetching(true);
    setFetchError(null);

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

  // Restore draft & initialize loaded version
  useEffect(() => {
    if (!liveTicket) return;
    if (loadedVersion === null) {
      setLoadedVersion(liveTicket.version);
      const savedDraft = readReplyDraft(`cust:${liveTicket.id}`);
      if (savedDraft) setReplyBody(savedDraft);
    }
  }, [liveTicket, loadedVersion]);

  // Debounced reply draft autosave
  useEffect(() => {
    if (!liveTicket || liveTicket.status === 'Resolved') return;
    const timer = window.setTimeout(() => {
      saveReplyDraft(`cust:${liveTicket.id}`, replyBody);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [liveTicket, replyBody]);

  const handleRefresh = async () => {
    await refreshTickets();
    const res = await fetchTicketById(decodedId);
    if (res.ok) {
      setFetchedTicket(res.data);
      setLoadedVersion(res.data.version);
      setFetchError(null);
      pushToast({ tone: 'info', title: 'Synced to latest update' });
    }
  };

  const handleSendReply = async () => {
    if (!liveTicket) return;
    const check = validateReplyBody(replyBody);
    if (!check.valid) {
      setReplyError(check.error ?? 'Reply cannot be empty.');
      return;
    }

    setReplyError('');
    setSendingReply(true);
    const result = await addCustomerReply(
      liveTicket.id,
      replyBody,
      loadedVersion ?? liveTicket.version
    );
    setSendingReply(false);

    if (result.ok) {
      setFetchedTicket(result.data);
      setLoadedVersion(result.data.version);
      setReplyBody('');
      saveReplyDraft(`cust:${liveTicket.id}`, '');
      pushToast({
        tone: 'success',
        title: 'Reply sent',
        description: 'Orbit Retail Support can now see your message.',
      });
      return;
    }

    if (result.error.code === 'VERSION_CONFLICT' && result.error.conflictTicket) {
      setFetchedTicket(result.error.conflictTicket);
      void refreshTickets();
    }
    setReplyError(result.error.message);
  };

  if (fetching && !liveTicket) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16">
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-xl bg-white border border-slate-200" />
          <div className="h-64 animate-pulse rounded-xl bg-white border border-slate-200" />
        </div>
      </div>
    );
  }

  if (!liveTicket) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6 text-center">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <h1 className="text-xl font-bold text-[#0B1F3A]">Ticket not found</h1>
          <p className="mt-2 text-sm text-slate-600">
            {fetchError ??
              `No ticket matching "${decodedId}" exists in your account. Customers can only view their own tickets.`}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              to="/my-tickets"
              className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Back to My Tickets
            </Link>
            <Link
              to="/tickets/new"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
            >
              Raise a Ticket
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const showRefund =
    CATEGORY_META[liveTicket.category].refundRelevant || Boolean(liveTicket.refundStatus);
  const steps: Array<'Open' | 'In Progress' | 'Resolved'> = ['Open', 'In Progress', 'Resolved'];
  const currentStepIndex = steps.indexOf(liveTicket.status);
  const isResolved = liveTicket.status === 'Resolved';
  const isStale = loadedVersion !== null && liveTicket.version !== loadedVersion;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Link
          to="/my-tickets"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#0B1F3A]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>My Tickets</span>
        </Link>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh Status</span>
        </button>
      </div>

      {isStale && (
        <div
          role="alert"
          className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">New update received</p>
              <p className="mt-0.5 text-xs text-amber-900">
                Support updated this ticket. Reload to sync before sending your reply.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoadedVersion(liveTicket.version);
              setReplyError('');
            }}
            className="rounded-lg bg-amber-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-900 whitespace-nowrap shrink-0"
          >
            Sync Latest
          </button>
        </div>
      )}

      {/* Header */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span className="font-mono font-semibold text-[#2563EB] tabular-nums">
                {liveTicket.id}
              </span>
              <span aria-hidden="true">·</span>
              <span>{liveTicket.category}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Created {formatDateTime(liveTicket.createdAt)}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#0B1F3A]">
              {liveTicket.subject}
            </h1>
          </div>
          <TicketStatusLabel status={liveTicket.status} />
        </div>

        {/* 3-State Progress Stepper */}
        <ol
          className="mt-6 grid grid-cols-3 gap-3 border-t border-slate-100 pt-5"
          aria-label="Ticket progress"
        >
          {steps.map((step, index) => {
            const reached = index <= currentStepIndex;
            return (
              <li key={step} className="flex flex-col gap-1.5">
                <div
                  className={`h-1.5 w-full rounded-full ${
                    reached
                      ? step === 'Resolved'
                        ? 'bg-emerald-600'
                        : 'bg-[#2563EB]'
                      : 'bg-slate-200'
                  }`}
                />
                <span className={`text-xs font-medium ${reached ? 'text-[#0B1F3A]' : 'text-slate-400'}`}>
                  {step}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3 lg:items-start">
        <div className="lg:col-span-2 space-y-6">
          {isResolved && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>This ticket has been resolved</span>
              </div>
              <p className="mt-1 text-xs text-emerald-800 tabular-nums">
                Resolved on {formatDateTime(liveTicket.resolvedAt)} by Orbit Retail Support. This conversation is now read-only.
              </p>
            </div>
          )}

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
                          msg.authorRole === 'agent' ? 'font-medium text-[#2563EB]' : 'text-slate-500'
                        }`}
                      >
                        {msg.authorRole === 'agent' ? 'Orbit Retail Support' : 'Customer'}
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

          {/* Customer Follow-Up Reply Composer (enabled until Resolved) */}
          {!isResolved && (
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-[#0B1F3A]">Send a Follow-Up Reply</h2>
              <p className="mt-1 text-xs text-slate-500">
                Add extra details or respond to Orbit Retail Support while your ticket is {liveTicket.status}.
              </p>

              <label htmlFor="customer-reply" className="sr-only">
                Follow-up reply message
              </label>
              <textarea
                id="customer-reply"
                rows={4}
                value={replyBody}
                onChange={(e) => {
                  setReplyBody(e.target.value);
                  if (replyError) setReplyError('');
                }}
                maxLength={FIELD_LIMITS.replyMax}
                aria-invalid={Boolean(replyError)}
                placeholder="Write a follow-up message for Orbit Retail Support…"
                className="mt-3 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm leading-6 text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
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

              <div className="mt-4 flex justify-end border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => void handleSendReply()}
                  disabled={sendingReply}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>{sendingReply ? 'Sending…' : 'Send Reply'}</span>
                </button>
              </div>
            </section>
          )}
        </div>

        {/* Right Details Column */}
        <aside className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-[#0B1F3A]">Ticket Summary</h2>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Customer</dt>
                <dd className="font-medium text-[#0B1F3A]">{liveTicket.customerName}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Support Team</dt>
                <dd className="text-[#0B1F3A]">
                  {liveTicket.status === 'Open' ? 'Awaiting review' : 'Orbit Retail Support'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Last Updated</dt>
                <dd className="font-mono text-xs text-slate-700 tabular-nums">
                  {formatDateTime(liveTicket.updatedAt)}
                </dd>
              </div>
              {liveTicket.firstResponseAt && (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-slate-500">First Response</dt>
                  <dd className="font-mono text-xs text-slate-700 tabular-nums">
                    {formatDateTime(liveTicket.firstResponseAt)}
                  </dd>
                </div>
              )}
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
    </div>
  );
}
