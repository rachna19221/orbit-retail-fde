import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AI_REPLY_FRIENDLY_ERROR,
  type AiReplySuggestionRecord,
  type SuggestReplyApiResponse,
} from '../../domain/aiReply';

interface AdminAiSuggestedReplyProps {
  ticketId: string;
  ticketStatus: 'Open' | 'In Progress' | 'Resolved';
  contextKey: string;
  onUseReply: (suggestion: AiReplySuggestionRecord, mode: 'use' | 'edit') => void;
  onSuggestionLoaded?: (suggestion: AiReplySuggestionRecord | null) => void;
  onAuditEvent?: (eventType: 'dismissed', contextHash: string) => void;
}

export function AdminAiSuggestedReply({
  ticketId,
  ticketStatus,
  contextKey,
  onUseReply,
  onSuggestionLoaded,
  onAuditEvent,
}: AdminAiSuggestedReplyProps) {
  const { session, isAdmin } = useAuth();
  const [loading, setLoading] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [suggestion, setSuggestion] = useState<AiReplySuggestionRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [fromCache, setFromCache] = useState(false);

  const requestedKeysRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchSuggestion = useCallback(
    async (forceRegenerate: boolean) => {
      const token = session?.access_token;
      if (!token || !isAdmin || !ticketId || ticketStatus === 'Resolved') return;

      if (forceRegenerate) {
        setRegenerating(true);
        setDismissed(false);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await fetch(
          `/api/admin/tickets/${encodeURIComponent(ticketId)}/suggest-reply`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ forceRegenerate }),
          }
        );

        if (!mountedRef.current) return;

        if (res.status === 409) {
          setSuggestion(null);
          onSuggestionLoaded?.(null);
          return;
        }

        const data = (await res.json().catch(() => ({}))) as SuggestReplyApiResponse;
        if (!mountedRef.current) return;

        if (!res.ok || !data.suggestion) {
          setError(data.error || AI_REPLY_FRIENDLY_ERROR);
          setSuggestion(null);
          onSuggestionLoaded?.(null);
          return;
        }

        setSuggestion(data.suggestion);
        setFromCache(Boolean(data.fromCache));
        if (data.suggestion.status === 'dismissed' && !forceRegenerate) {
          setDismissed(true);
        }
        onSuggestionLoaded?.(data.suggestion);
      } catch {
        if (!mountedRef.current) return;
        setError(AI_REPLY_FRIENDLY_ERROR);
        onSuggestionLoaded?.(null);
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRegenerating(false);
        }
      }
    },
    [isAdmin, onSuggestionLoaded, session?.access_token, ticketId, ticketStatus]
  );

  // Auto-generate once per ticket context when opening an unresolved ticket.
  // Never blocks ticket loading and never runs on Resolved tickets.
  useEffect(() => {
    if (!isAdmin || ticketStatus === 'Resolved' || !session?.access_token || !ticketId) {
      return;
    }
    const requestKey = `${ticketId}:${contextKey}`;
    if (requestedKeysRef.current.has(requestKey)) return;
    requestedKeysRef.current.add(requestKey);
    void fetchSuggestion(false);
  }, [contextKey, fetchSuggestion, isAdmin, session?.access_token, ticketId, ticketStatus]);

  if (!isAdmin || ticketStatus === 'Resolved') return null;

  const handleDismiss = () => {
    setDismissed(true);
    if (suggestion?.contextHash) {
      onAuditEvent?.('dismissed', suggestion.contextHash);
    }
  };

  if (dismissed) {
    return (
      <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
        <span>AI suggested reply dismissed.</span>
        <button
          type="button"
          onClick={() => void fetchSuggestion(true)}
          disabled={regenerating}
          className="inline-flex items-center gap-1 font-semibold text-[#2563EB] hover:underline disabled:opacity-50"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span>Generate Suggestion</span>
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="AI Suggested Reply"
      className="mb-4 rounded-lg border border-blue-200 bg-blue-50/50 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-[#0B1F3A]">AI Suggested Reply</h3>
          {fromCache && suggestion && !loading && !regenerating && (
            <span className="text-[11px] text-slate-500">Cached</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchSuggestion(true)}
            disabled={loading || regenerating}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
          >
            {regenerating ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Regenerate</span>
          </button>
          {suggestion && (
            <button
              type="button"
              onClick={handleDismiss}
              disabled={loading || regenerating}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <span>Dismiss</span>
            </button>
          )}
        </div>
      </div>

      {(loading || regenerating) && !suggestion && (
        <div className="mt-3 space-y-2" aria-live="polite">
          <div className="h-3 w-11/12 animate-pulse rounded bg-blue-100" />
          <div className="h-3 w-4/5 animate-pulse rounded bg-blue-100" />
          <p className="text-xs text-slate-500">Drafting a contextual response…</p>
        </div>
      )}

      {error && !loading && !regenerating && (
        <div
          role="status"
          className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          {error}
        </div>
      )}

      {suggestion && (
        <div className="mt-3 space-y-3">
          {suggestion.requiresHumanReview && (
            <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-semibold">Human review recommended before sending</p>
                {suggestion.recommendedNextAction && (
                  <p className="mt-0.5 text-amber-800">{suggestion.recommendedNextAction}</p>
                )}
              </div>
            </div>
          )}

          <p className="whitespace-pre-wrap rounded-md border border-blue-100 bg-white px-3.5 py-2.5 text-sm leading-6 text-slate-800">
            {suggestion.suggestedReply}
          </p>

          {!suggestion.requiresHumanReview && suggestion.recommendedNextAction && (
            <p className="text-xs text-slate-600">
              <strong className="text-[#0B1F3A]">Next step:</strong>{' '}
              {suggestion.recommendedNextAction}
            </p>
          )}

          {suggestion.missingInformation.length > 0 && (
            <div className="text-xs text-slate-700">
              <span className="font-semibold text-[#0B1F3A]">Missing details to confirm:</span>{' '}
              <span>{suggestion.missingInformation.join(', ')}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onUseReply(suggestion, 'use')}
              disabled={regenerating}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Use Suggested Reply</span>
            </button>
            <button
              type="button"
              onClick={() => onUseReply(suggestion, 'edit')}
              disabled={regenerating}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit Reply</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
