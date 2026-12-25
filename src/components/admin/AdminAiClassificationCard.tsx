import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import {
  ALLOWED_AI_CATEGORIES,
  ALLOWED_AI_PRIORITIES,
  PRIORITY_LABELS,
  type AiPriority,
  type TicketClassificationHistoryEntry,
  type TicketClassificationRecord,
} from '../../domain/aiClassification';
import type { AiReplySuggestionRecord } from '../../domain/aiReply';
import {
  PRIORITY_REASON_LABELS,
  type PriorityReasonCode,
} from '../../domain/priorityEngine';
import { formatDateTime } from '../../domain/metrics';
import type { Ticket, TicketCategory } from '../../types/models';
import { PriorityBadge } from './PriorityBadge';

export interface AdminTicketClassificationState {
  isAdmin: boolean;
  canRunActions: boolean;
  loading: boolean;
  migrationPending: boolean;
  classification: TicketClassificationRecord | null;
  history: TicketClassificationHistoryEntry[];
  error: string | null;
  overrideCategory: TicketCategory | '';
  setOverrideCategory: (value: TicketCategory | '') => void;
  overridePriority: AiPriority | '';
  setOverridePriority: (value: AiPriority | '') => void;
  retrying: boolean;
  savingOverride: boolean;
  handleRetry: () => Promise<void>;
  handleSaveOverride: () => Promise<void>;
}

export function useAdminTicketClassification(ticketId: string): AdminTicketClassificationState {
  const { session, isAdmin } = useAuth();
  const { pushToast } = useApp();

  const [loading, setLoading] = useState(false);
  const [migrationPending, setMigrationPending] = useState(false);
  const [classification, setClassification] = useState<TicketClassificationRecord | null>(null);
  const [history, setHistory] = useState<TicketClassificationHistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [overrideCategory, setOverrideCategory] = useState<TicketCategory | ''>('');
  const [overridePriority, setOverridePriority] = useState<AiPriority | ''>('');
  const [retrying, setRetrying] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);

  const loadClassification = useCallback(async () => {
    const token = session?.access_token;
    if (!token || !isAdmin || !ticketId) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/tickets/${encodeURIComponent(ticketId)}/classification`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Could not load AI classification details.');
        return;
      }
      const data = (await res.json()) as {
        migrationPending: boolean;
        classification: TicketClassificationRecord | null;
        history: TicketClassificationHistoryEntry[];
      };
      setMigrationPending(Boolean(data.migrationPending));
      setClassification(data.classification ?? null);
      setHistory(data.history ?? []);
      setOverrideCategory(data.classification?.adminOverrideCategory ?? '');
      setOverridePriority(data.classification?.adminOverridePriority ?? '');
    } catch {
      setError('Classification service is currently unreachable.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, session?.access_token, ticketId]);

  useEffect(() => {
    void loadClassification();
  }, [loadClassification]);

  const handleRetry = useCallback(async () => {
    const token = session?.access_token;
    if (!token || retrying) return;

    setRetrying(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/tickets/${encodeURIComponent(ticketId)}/classification/retry`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Retry classification failed.');
        return;
      }
      const data = (await res.json()) as {
        migrationPending: boolean;
        classification?: TicketClassificationRecord | null;
        history?: TicketClassificationHistoryEntry[];
      };
      setMigrationPending(Boolean(data.migrationPending));
      if (data.classification !== undefined) {
        setClassification(data.classification);
      }
      if (data.history) {
        setHistory(data.history);
      }
      pushToast({
        tone: data.migrationPending ? 'info' : 'success',
        title: data.migrationPending
          ? 'Classification ran (migration pending)'
          : 'Classification updated',
      });
    } catch {
      setError('Could not reach classification retry endpoint.');
    } finally {
      setRetrying(false);
    }
  }, [pushToast, retrying, session?.access_token, ticketId]);

  const handleSaveOverride = useCallback(async () => {
    const token = session?.access_token;
    if (!token || savingOverride) return;
    if (!overrideCategory && !overridePriority) {
      setError('Select a category or priority override to save.');
      return;
    }

    setSavingOverride(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/tickets/${encodeURIComponent(ticketId)}/classification/override`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            category: overrideCategory || undefined,
            priority: overridePriority || undefined,
          }),
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Unable to save override.');
        return;
      }
      const data = (await res.json()) as {
        classification: TicketClassificationRecord | null;
        history: TicketClassificationHistoryEntry[];
      };
      setClassification(data.classification ?? null);
      setHistory(data.history ?? []);
      pushToast({ tone: 'success', title: 'Classification override saved' });
    } catch {
      setError('Could not save override right now.');
    } finally {
      setSavingOverride(false);
    }
  }, [overrideCategory, overridePriority, pushToast, savingOverride, session?.access_token, ticketId]);

  return {
    isAdmin,
    canRunActions: Boolean(session?.access_token),
    loading,
    migrationPending,
    classification,
    history,
    error,
    overrideCategory,
    setOverrideCategory,
    overridePriority,
    setOverridePriority,
    retrying,
    savingOverride,
    handleRetry,
    handleSaveOverride,
  };
}

export function AdminAiClassificationSummaryCard({
  state,
}: {
  state: AdminTicketClassificationState;
}) {
  if (!state.isAdmin) return null;

  const { classification, loading, migrationPending, error, retrying, canRunActions, handleRetry } =
    state;

  const effectivePriority =
    classification?.adminOverridePriority ??
    classification?.effectivePriority ??
    classification?.aiPriority ??
    null;

  const reasonLabel = classification?.priorityReasonCode
    ? (PRIORITY_REASON_LABELS[classification.priorityReasonCode as PriorityReasonCode] ??
      classification.priorityReasonCode)
    : null;

  return (
    <section
      aria-labelledby="admin-ai-classification-heading"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
          <h2
            id="admin-ai-classification-heading"
            className="text-sm font-semibold text-[#0B1F3A]"
          >
            AI Classification &amp; Priority
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying || !canRunActions}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
        >
          {retrying ? (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{retrying ? 'Running…' : 'Classify / Retry'}</span>
        </button>
      </div>

      {migrationPending && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            Database migration <code className="font-mono">supabase/002_ai_classification.sql</code>{' '}
            is not installed yet. Run migrations in Supabase SQL Editor to store classifications.
          </span>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-xs font-medium text-red-700">
          {error}
        </p>
      )}

      {loading && !classification ? (
        <p className="mt-3 text-xs text-slate-500">Loading classification…</p>
      ) : classification ? (
        <dl className="mt-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Effective Priority</dt>
            <dd className="flex items-center gap-1.5">
              <PriorityBadge priority={effectivePriority} showLabel />
              {classification.adminOverridePriority && (
                <span className="text-[11px] font-medium text-[#2563EB]">Override</span>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">AI Category</dt>
            <dd className="font-medium text-[#0B1F3A] text-right">
              {classification.adminOverrideCategory ?? classification.aiCategory ?? '—'}
              {classification.adminOverrideCategory && (
                <span className="ml-1.5 text-[11px] font-medium text-[#2563EB]">(Override)</span>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Original Gemini</dt>
            <dd className="font-mono text-slate-700">
              {classification.aiPriority ? PRIORITY_LABELS[classification.aiPriority] : '—'}
            </dd>
          </div>
          {reasonLabel && (
            <div className="flex items-start justify-between gap-3">
              <dt className="text-slate-500 shrink-0">Reason</dt>
              <dd className="text-right text-slate-700">{reasonLabel}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Status</dt>
            <dd className="font-medium capitalize text-[#0B1F3A]">
              {classification.classificationStatus}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Source</dt>
            <dd className="font-medium text-[#0B1F3A]">
              {classification.classificationSource === 'gemini'
                ? 'Gemini'
                : classification.classificationSource === 'fallback'
                  ? 'Fallback'
                  : 'Manual'}
            </dd>
          </div>
          {classification.reviewRequired && (
            <div className="flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span className="font-medium">Human review flagged</span>
            </div>
          )}
        </dl>
      ) : (
        !migrationPending && (
          <p className="mt-3 text-xs text-slate-500">
            No classification saved for this ticket yet. Click{' '}
            <strong className="text-slate-700">Classify / Retry</strong> to run Gemini.
          </p>
        )
      )}
    </section>
  );
}

export function AdminAiOverrideCard({
  state,
}: {
  state: AdminTicketClassificationState;
}) {
  if (!state.isAdmin || state.migrationPending) return null;

  const {
    overrideCategory,
    setOverrideCategory,
    overridePriority,
    setOverridePriority,
    savingOverride,
    handleSaveOverride,
  } = state;

  return (
    <section
      aria-labelledby="admin-override-heading"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <h2 id="admin-override-heading" className="text-sm font-semibold text-[#0B1F3A]">
        Admin Override
      </h2>
      <div className="mt-3 space-y-2.5">
        <label className="block text-xs text-slate-600">
          Category
          <select
            value={overrideCategory}
            onChange={(e) => setOverrideCategory(e.target.value as TicketCategory | '')}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
          >
            <option value="">No category override</option>
            {ALLOWED_AI_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs text-slate-600">
          Priority (Admin only)
          <select
            value={overridePriority}
            onChange={(e) => setOverridePriority(e.target.value as AiPriority | '')}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
          >
            <option value="">No priority override</option>
            {ALLOWED_AI_PRIORITIES.map((pri) => (
              <option key={pri} value={pri}>
                {PRIORITY_LABELS[pri]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => void handleSaveOverride()}
          disabled={savingOverride || (!overrideCategory && !overridePriority)}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#102B52] disabled:opacity-50"
        >
          {savingOverride ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>Save Override</span>
        </button>
      </div>
    </section>
  );
}

export function AdminAiHistoryCard({
  state,
}: {
  state: AdminTicketClassificationState;
}) {
  const [expanded, setExpanded] = useState(false);

  if (!state.isAdmin) return null;

  return (
    <section
      aria-labelledby="classification-history-heading"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between text-left"
      >
        <h2 id="classification-history-heading" className="text-sm font-semibold text-[#0B1F3A]">
          Classification History ({state.history.length})
        </h2>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        state.history.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No classification history recorded yet.</p>
        ) : (
          <ul className="mt-3 space-y-2.5 divide-y divide-slate-100 text-[11px] text-slate-600">
            {state.history.map((entry) => (
              <li key={entry.id} className="pt-2.5 first:pt-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-semibold capitalize text-[#0B1F3A]">
                    {entry.eventType === 'classified' && (
                      <CheckCircle2 className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                    )}
                    {entry.eventType} ({entry.classificationSource})
                  </span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {formatDateTime(entry.createdAt)}
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-slate-700">
                  {entry.overrideCategory ?? entry.aiCategory ?? '—'} · AI:{' '}
                  {entry.aiPriority ?? '—'}
                  {entry.effectivePriority ? ` · Eff: ${entry.effectivePriority}` : ''}
                  {entry.disposition ? ` · ${entry.disposition}` : ''}
                  {entry.errorCode ? ` · ${entry.errorCode}` : ''}
                </p>
                {(entry.priorityReasonCode || entry.decisionReason) && (
                  <p className="mt-0.5 text-slate-500">
                    {entry.decisionReason ?? entry.priorityReasonCode}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}

export function AdminTechnicalMetadataCard({
  ticket,
  classification,
  suggestion,
}: {
  ticket: Ticket;
  classification: TicketClassificationRecord | null;
  suggestion?: AiReplySuggestionRecord | null;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section
      aria-labelledby="technical-metadata-heading"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between text-left"
      >
        <h2 id="technical-metadata-heading" className="text-sm font-semibold text-[#0B1F3A]">
          Technical Metadata
        </h2>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
        )}
      </button>

      {expanded && (
        <dl className="mt-3.5 space-y-2.5 border-t border-slate-100 pt-3.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Ticket ID</dt>
            <dd className="font-mono text-[#0B1F3A] tabular-nums">{ticket.id}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Customer Ref</dt>
            <dd className="font-mono text-slate-700 truncate max-w-[160px]">{ticket.customerId}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Record Version</dt>
            <dd className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
              v{ticket.version}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Last Updated</dt>
            <dd className="font-mono text-[#0B1F3A] tabular-nums">
              {formatDateTime(ticket.updatedAt)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">First Response</dt>
            <dd className="font-mono text-[#0B1F3A] tabular-nums">
              {formatDateTime(ticket.firstResponseAt)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Resolved At</dt>
            <dd className="font-mono text-[#0B1F3A] tabular-nums">
              {formatDateTime(ticket.resolvedAt)}
            </dd>
          </div>
          {classification && (
            <>
              <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500">Classifier Model</dt>
                <dd className="font-mono text-slate-700">
                  {classification.responseModel ?? classification.modelName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Classifier Tokens</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {classification.inputTokens ?? '—'} in / {classification.outputTokens ?? '—'} out
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Classifier Latency</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {classification.latencyMs !== null ? `${classification.latencyMs}ms` : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Retries / Error</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {classification.retryCount} · {classification.errorCode ?? 'None'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Rules / Prompt</dt>
                <dd className="font-mono text-slate-700">
                  {classification.rulesVersion ?? '—'} / {classification.promptVersion}
                </dd>
              </div>
            </>
          )}
          {suggestion && (
            <>
              <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between gap-3">
                <dt className="text-slate-500">Reply Model</dt>
                <dd className="font-mono text-slate-700">
                  {suggestion.responseModel ?? suggestion.modelName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Reply Tokens</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {suggestion.inputTokens ?? '—'} in / {suggestion.outputTokens ?? '—'} out
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Reply Latency / Retries</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  {suggestion.latencyMs !== null ? `${suggestion.latencyMs}ms` : '—'} ·{' '}
                  {suggestion.retryCount}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Suggestion Version</dt>
                <dd className="font-mono text-slate-700 tabular-nums">
                  v{suggestion.suggestionVersion} ({suggestion.promptVersion})
                </dd>
              </div>
            </>
          )}
        </dl>
      )}
    </section>
  );
}

interface AdminAiClassificationCardProps {
  ticketId: string;
}

export function AdminAiClassificationCard({ ticketId }: AdminAiClassificationCardProps) {
  const state = useAdminTicketClassification(ticketId);
  if (!state.isAdmin) return null;

  return (
    <div className="space-y-5">
      <AdminAiClassificationSummaryCard state={state} />
      <AdminAiOverrideCard state={state} />
      <AdminAiHistoryCard state={state} />
    </div>
  );
}
