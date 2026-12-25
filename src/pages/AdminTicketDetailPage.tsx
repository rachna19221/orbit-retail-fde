import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  RefreshCw,
  Send,
  UserCheck,
} from 'lucide-react';
import { CATEGORY_META, FIELD_LIMITS } from '../config/constants';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import type { AiReplySuggestionRecord } from '../domain/aiReply';
import { formatDateTime, formatElapsedWaitingTime } from '../domain/metrics';
import { validateReplyBody } from '../domain/validation';
import { readReplyDraft, saveReplyDraft } from '../storage/draftStorage';
import type { Ticket } from '../types/models';
import {
  AdminAiClassificationSummaryCard,
  AdminAiHistoryCard,
  AdminAiOverrideCard,
  AdminTechnicalMetadataCard,
  useAdminTicketClassification,
} from '../components/admin/AdminAiClassificationCard';
import { AdminAiSuggestedReply } from '../components/admin/AdminAiSuggestedReply';
import { OrderDetailsCard, RefundDetailsCard } from '../components/shared/OrderSummaryPanel';
import { TicketStatusLabel } from '../components/shared/StatusText';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';

export function AdminTicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { session } = useAuth();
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
  const [activityExpanded, setActivityExpanded] = useState(false);

  // AI Suggested Reply state (never auto-sends or overwrites manual drafts without confirmation)
  const [activeSuggestion, setActiveSuggestion] = useState<AiReplySuggestionRecord | null>(null);
  const [pendingOverwrite, setPendingOverwrite] = useState<{
    suggestion: AiReplySuggestionRecord;
    mode: 'use' | 'edit';
  } | null>(null);
  const [appliedSuggestionMeta, setAppliedSuggestionMeta] = useState<{
    text: string;
    contextHash: string;
  } | null>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const liveTicket = liveFromContext ?? fetchedTicket;
  const classificationState = useAdminTicketClassification(liveTicket?.id ?? decodedId);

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

  const sendSuggestionAuditEvent = useCallback(
    (eventType: 'accepted' | 'edited' | 'dismissed', contextHash: string) => {
      const token = session?.access_token;
      if (!token || !liveTicket) return;
      void fetch(
        `/api/admin/tickets/${encodeURIComponent(liveTicket.id)}/suggest-reply/event`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ eventType, contextHash }),
        }
      ).catch(() => {
        // Non-blocking audit call; never disrupt agent workflow
      });
    },
    [liveTicket, session?.access_token]
  );

  const applySuggestion = useCallback(
    (suggestion: AiReplySuggestionRecord, mode: 'use' | 'edit') => {
      setReplyBody(suggestion.suggestedReply);
      setReplyError('');
      setAppliedSuggestionMeta({
        text: suggestion.suggestedReply,
        contextHash: suggestion.contextHash,
      });
      if (liveTicket) {
        saveReplyDraft(`admin:${liveTicket.id}`, suggestion.suggestedReply);
      }
      if (mode === 'edit') {
        window.setTimeout(() => {
          replyTextareaRef.current?.focus();
        }, 0);
      }
      pushToast({
        tone: 'info',
        title: mode === 'edit' ? 'Draft ready to edit' : 'Suggested reply inserted',
        description: 'Review carefully before sending to the customer.',
      });
    },
    [liveTicket, pushToast]
  );

  const handleUseSuggestedReply = useCallback(
    (suggestion: AiReplySuggestionRecord, mode: 'use' | 'edit') => {
      const hasExistingDraft = replyBody.trim().length > 0;
      const matchesSuggestion = replyBody.trim() === suggestion.suggestedReply.trim();
      if (hasExistingDraft && !matchesSuggestion) {
        setPendingOverwrite({ suggestion, mode });
        return;
      }
      applySuggestion(suggestion, mode);
    },
    [applySuggestion, replyBody]
  );

  if (fetching && !liveTicket) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-12">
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
    CATEGORY_META[liveTicket.category].refundRelevant ||
    Boolean(liveTicket.refundStatus) ||
    Boolean(liveTicket.orderDetails?.refund);
  const isResolved = liveTicket.status === 'Resolved';
  const elapsedWaiting = formatElapsedWaitingTime(
    liveTicket.createdAt,
    isResolved ? liveTicket.resolvedAt : null
  );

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

  const recordReplyUsageAudit = (sentBody: string) => {
    if (!appliedSuggestionMeta) return;
    const eventType =
      sentBody.trim() === appliedSuggestionMeta.text.trim() ? 'accepted' : 'edited';
    sendSuggestionAuditEvent(eventType, appliedSuggestionMeta.contextHash);
    setAppliedSuggestionMeta(null);
  };

  const handleReply = async () => {
    const check = validateReplyBody(replyBody);
    if (!check.valid) {
      setReplyError(check.error ?? 'Response cannot be empty.');
      return;
    }
    setReplyError('');
    setBusyAction('reply');
    const submittedBody = replyBody;
    const result = await replyToTicket(liveTicket.id, submittedBody, effectiveExpectedVersion);
    setBusyAction(null);

    if (result.ok) {
      recordReplyUsageAudit(submittedBody);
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
    const submittedBody = replyBody;
    const result = await resolveTicket(liveTicket.id, submittedBody, effectiveExpectedVersion);
    setBusyAction(null);

    if (result.ok) {
      recordReplyUsageAudit(submittedBody);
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

  const suggestionContextKey = `${liveTicket.version}:${liveTicket.messages.length}:${liveTicket.status}:${liveTicket.orderDetails?.deliveryStatus ?? ''}:${liveTicket.refundStatus ?? ''}`;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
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
          className="mt-4 flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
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

      {/* Responsive 65% / 35% Two-Column Layout */}
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] lg:items-start">
        {/* LEFT PANEL — 65% */}
        <div className="min-w-0 space-y-5">
          {/* Ticket Summary Header */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-[#2563EB] tabular-nums">
                    {liveTicket.id}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{liveTicket.category}</span>
                </div>
                <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#0B1F3A]">
                  {liveTicket.subject}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <TicketStatusLabel status={liveTicket.status} />
                {liveTicket.status === 'Open' && (
                  <button
                    type="button"
                    onClick={() => void handleClaim()}
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60 whitespace-nowrap"
                  >
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{busyAction === 'claim' ? 'Starting…' : 'Start Review'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 text-xs sm:grid-cols-3">
              <div>
                <p className="text-slate-500">Customer</p>
                <p className="mt-0.5 font-semibold text-[#0B1F3A]">{liveTicket.customerName}</p>
                <p className="text-slate-600 break-all">{liveTicket.customerEmail}</p>
              </div>
              <div>
                <p className="text-slate-500">Created</p>
                <p className="mt-0.5 font-mono text-[#0B1F3A] tabular-nums">
                  {formatDateTime(liveTicket.createdAt)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">{isResolved ? 'Time to Resolution' : 'Waiting Time'}</p>
                <p className="mt-0.5 inline-flex items-center gap-1.5 font-mono font-semibold text-[#0B1F3A] tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <span>{elapsedWaiting}</span>
                </p>
              </div>
            </div>
          </section>

          {/* Conversation History */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-[#0B1F3A]">Conversation History</h2>
            <div className="mt-4 space-y-5 divide-y divide-slate-100">
              {liveTicket.messages.map((msg, idx) => (
                <article key={msg.id} className={idx === 0 ? '' : 'pt-5'}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-semibold text-[#0B1F3A]">{msg.authorName}</span>
                      <span
                        className={`text-xs ${
                          msg.authorRole === 'agent'
                            ? 'text-[#2563EB] font-medium'
                            : 'text-slate-500'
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

          {/* AI Suggested Reply + Editable Response Composer */}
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
                    Resolved on {formatDateTime(liveTicket.resolvedAt)}. Resolved tickets are
                    read-only for both admin and customer.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <AdminAiSuggestedReply
                  ticketId={liveTicket.id}
                  ticketStatus={liveTicket.status}
                  contextKey={suggestionContextKey}
                  onUseReply={handleUseSuggestedReply}
                  onSuggestionLoaded={setActiveSuggestion}
                  onAuditEvent={sendSuggestionAuditEvent}
                />

                <label htmlFor="admin-reply" className="block text-sm font-medium text-[#0B1F3A]">
                  Customer-visible response
                </label>
                <textarea
                  ref={replyTextareaRef}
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
                    {liveTicket.status === 'Open'
                      ? ' (first reply moves ticket to In Progress)'
                      : ''}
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

          {/* Collapsible Activity History */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <button
              type="button"
              onClick={() => setActivityExpanded((prev) => !prev)}
              aria-expanded={activityExpanded}
              className="flex w-full items-center justify-between text-left"
            >
              <h2 className="text-sm font-semibold text-[#0B1F3A]">
                Activity History ({liveTicket.activityHistory.length})
              </h2>
              {activityExpanded ? (
                <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
              )}
            </button>

            {activityExpanded && (
              <ol className="mt-4 space-y-3 divide-y divide-slate-100 border-t border-slate-100 pt-3 text-xs">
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
            )}
          </section>
        </div>

        {/* RIGHT PANEL — 35% (Exact required order) */}
        <aside className="min-w-0 space-y-5">
          {/* 1. AI Classification & Priority */}
          <AdminAiClassificationSummaryCard state={classificationState} />

          {/* 2. Order Details */}
          <OrderDetailsCard
            orderId={liveTicket.orderId}
            orderDetails={liveTicket.orderDetails}
          />

          {/* 3. Refund Details (when applicable) */}
          {showRefund && (
            <RefundDetailsCard
              orderDetails={liveTicket.orderDetails}
              refundStatusOverride={liveTicket.refundStatus}
            />
          )}

          {/* 4. Admin Override */}
          <AdminAiOverrideCard state={classificationState} />

          {/* 5. Classification History */}
          <AdminAiHistoryCard state={classificationState} />

          {/* 6. Technical Metadata (collapsed by default) */}
          <AdminTechnicalMetadataCard
            ticket={liveTicket}
            classification={classificationState.classification}
            suggestion={activeSuggestion}
          />
        </aside>
      </div>

      {/* Confirm overwrite when draft already exists */}
      <ConfirmDialog
        open={pendingOverwrite !== null}
        title="Replace existing draft?"
        description="You already have text in the response box. Replacing it with the AI suggested reply will discard your current draft."
        confirmLabel="Replace Draft"
        onConfirm={() => {
          if (pendingOverwrite) {
            applySuggestion(pendingOverwrite.suggestion, pendingOverwrite.mode);
          }
          setPendingOverwrite(null);
        }}
        onCancel={() => setPendingOverwrite(null)}
      />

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
