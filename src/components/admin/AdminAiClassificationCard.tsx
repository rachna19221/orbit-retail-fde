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
import {
  PRIORITY_REASON_LABELS,
  type PriorityReasonCode,
} from '../../domain/priorityEngine';
import { formatDateTime } from '../../domain/metrics';
import type { TicketCategory } from '../../types/models';

interface AdminAiClassificationCardProps {
  ticketId: string;
}

export function AdminAiClassificationCard({ ticketId }: AdminAiClassificationCardProps) {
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
  const [showHistory, setShowHistory] = useState(false);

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

  const handleRetry = async () => {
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
  };

  const handleSaveOverride = async () => {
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
  };

  if (!isAdmin) return null;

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
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
          <h2
            id="admin-ai-classification-heading"
            className="text-sm font-semibold text-[#0B1F3A]"
          >
            AI Classification (Admin)
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying || !session?.access_token}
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
            is not installed yet. Run it in your Supabase SQL Editor to store predictions and
            overrides.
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
        <dl className="mt-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">AI Category</dt>
            <dd className="font-medium text-[#0B1F3A]">{classification.aiCategory ?? '—'}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Effective Priority</dt>
            <dd className="font-mono font-semibold text-[#0B1F3A]">
              {effectivePriority ? PRIORITY_LABELS[effectivePriority] : '—'}
              {classification.adminOverridePriority && (
                <span className="ml-1.5 font-sans font-normal text-[#2563EB]">(Override)</span>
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
          {classification.rulesVersion && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Rules / Review</dt>
              <dd className="font-mono text-slate-700">
                {classification.rulesVersion} · {classification.reviewRequired ? 'Review needed' : 'OK'}
              </dd>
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
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Model</dt>
            <dd className="font-mono text-slate-700">
              {classification.responseModel ?? classification.modelName}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Latency / Tokens</dt>
            <dd className="font-mono text-slate-700 tabular-nums">
              {classification.latencyMs !== null ? `${classification.latencyMs}ms` : '—'} ·{' '}
              {classification.inputTokens ?? '—'}/{classification.outputTokens ?? '—'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Retries / Error</dt>
            <dd className="font-mono text-slate-700 tabular-nums">
              {classification.retryCount} · {classification.errorCode ?? 'None'}
            </dd>
          </div>
          {classification.adminOverrideCategory && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Override Category</dt>
              <dd className="font-medium text-[#2563EB]">
                {classification.adminOverrideCategory}
              </dd>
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

      {!migrationPending && (
        <div className="mt-4 border-t border-slate-100 pt-4 space-y-2.5">
          <p className="text-xs font-semibold text-[#0B1F3A]">Admin Override</p>
          <div className="space-y-2">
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
          </div>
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
      )}

      {history.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setShowHistory((prev) => !prev)}
            className="flex w-full items-center justify-between text-xs font-medium text-slate-600 hover:text-[#0B1F3A]"
          >
            <span>History ({history.length})</span>
            {showHistory ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          {showHistory && (
            <ul className="mt-2 space-y-2 divide-y divide-slate-100 text-[11px] text-slate-600">
              {history.map((entry) => (
                <li key={entry.id} className="pt-2 first:pt-0">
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
                    {entry.overrideCategory ?? entry.aiCategory ?? '—'} ·{' '}
                    AI: {entry.aiPriority ?? '—'}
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
          )}
        </div>
      )}
    </section>
  );
}
