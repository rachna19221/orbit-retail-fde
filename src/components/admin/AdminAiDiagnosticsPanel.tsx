import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  SMOKE_TEST_EXPECTED,
  SMOKE_TEST_INPUT,
  type AdminDiagnosticsResponse,
  type AdminSmokeTestResponse,
} from '../../domain/aiClassification';
import { formatDateTime } from '../../domain/metrics';

function formatStatusLabel(value: string): string {
  switch (value) {
    case 'healthy':
      return 'Healthy';
    case 'degraded':
      return 'Degraded';
    case 'unavailable':
      return 'Unavailable';
    case 'untested':
      return 'Untested';
    case 'ready':
      return 'Ready';
    case 'migration_pending':
      return 'Migration pending';
    case 'admin_token_only':
      return 'Least-privilege (user token)';
    default:
      return 'Unknown';
  }
}

export function AdminAiDiagnosticsPanel() {
  const { session, isAdmin } = useAuth();
  const [diagnostics, setDiagnostics] = useState<AdminDiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [smokeRunning, setSmokeRunning] = useState(false);
  const [smokeResult, setSmokeResult] = useState<AdminSmokeTestResponse | null>(null);
  const [smokeError, setSmokeError] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    const token = session?.access_token;
    if (!token || !isAdmin) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/ai/diagnostics', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Could not load AI diagnostics.');
        return;
      }
      const data = (await res.json()) as AdminDiagnosticsResponse;
      setDiagnostics(data);
    } catch {
      setError('Server diagnostics endpoint is unavailable.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, session?.access_token]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const handleRunSmokeTest = async () => {
    const token = session?.access_token;
    if (!token || !isAdmin || smokeRunning) return;

    setSmokeRunning(true);
    setSmokeError(null);
    setSmokeResult(null);
    try {
      const res = await fetch('/api/admin/ai/smoke-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setSmokeError(body.error ?? 'Smoke test request failed.');
        return;
      }
      const data = (await res.json()) as AdminSmokeTestResponse;
      setSmokeResult(data);
      // Refresh diagnostics snapshot to reflect latest live response metrics
      void loadDiagnostics();
    } catch {
      setSmokeError('Could not reach the smoke test endpoint.');
    } finally {
      setSmokeRunning(false);
    }
  };

  if (!isAdmin) return null;

  return (
    <section
      aria-labelledby="admin-ai-diagnostics-heading"
      className="mt-8 rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
            <h2
              id="admin-ai-diagnostics-heading"
              className="text-base font-semibold text-[#0B1F3A]"
            >
              AI Classification Diagnostics (Admin Only)
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
            Temporary verification panel for the server-side Gemini integration. Billing tier is
            reported as <strong className="text-slate-800">Unverified</strong> unless confirmed
            in your Google AI Studio / Cloud project.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadDiagnostics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRunSmokeTest()}
            disabled={smokeRunning || !session?.access_token}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {smokeRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{smokeRunning ? 'Running Smoke Test…' : 'Run AI Smoke Test'}</span>
          </button>
        </div>
      </div>

      <div className="p-6">
        {error && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {diagnostics ? (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-xs sm:grid-cols-3 lg:grid-cols-4">
            <div>
              <dt className="text-slate-500">Gemini SDK Available</dt>
              <dd className="mt-1 font-medium text-[#0B1F3A]">
                {diagnostics.sdkAvailable ? 'Yes (@google/genai)' : 'No'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">API Key Configured (Server)</dt>
              <dd className="mt-1 font-medium text-[#0B1F3A]">
                {diagnostics.apiKeyConfigured ? 'Configured' : 'Missing'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Configured Model</dt>
              <dd className="mt-1 font-mono font-medium text-[#0B1F3A]">
                {diagnostics.configuredModel}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Actual Response Model</dt>
              <dd className="mt-1 font-mono font-medium text-[#0B1F3A]">
                {diagnostics.lastResponseModel ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Billing Tier</dt>
              <dd className="mt-1 font-medium text-amber-700">Unverified</dd>
            </div>
            <div>
              <dt className="text-slate-500">Connectivity Status</dt>
              <dd className="mt-1 font-medium text-[#0B1F3A]">
                {formatStatusLabel(diagnostics.connectivityStatus)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Last Source</dt>
              <dd className="mt-1 font-medium text-[#0B1F3A]">
                {diagnostics.lastSource === 'gemini'
                  ? 'Gemini Live'
                  : diagnostics.lastSource === 'fallback'
                    ? 'Fallback'
                    : diagnostics.lastSource === 'manual'
                      ? 'Manual'
                      : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">DB Persistence Status</dt>
              <dd className="mt-1 font-medium text-[#0B1F3A]">
                {formatStatusLabel(diagnostics.persistenceStatus)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Last HTTP Status</dt>
              <dd className="mt-1 font-mono text-[#0B1F3A] tabular-nums">
                {diagnostics.lastHttpStatus ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Last Latency</dt>
              <dd className="mt-1 font-mono text-[#0B1F3A] tabular-nums">
                {diagnostics.lastLatencyMs !== null ? `${diagnostics.lastLatencyMs} ms` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Tokens (In / Out)</dt>
              <dd className="mt-1 font-mono text-[#0B1F3A] tabular-nums">
                {diagnostics.lastInputTokens ?? '—'} / {diagnostics.lastOutputTokens ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Schema Valid</dt>
              <dd className="mt-1 font-medium text-[#0B1F3A]">
                {diagnostics.lastSchemaValid === null
                  ? '—'
                  : diagnostics.lastSchemaValid
                    ? 'Valid'
                    : 'Invalid'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Prompt Version</dt>
              <dd className="mt-1 font-mono text-[#0B1F3A]">{diagnostics.promptVersion}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Last Error Code</dt>
              <dd className="mt-1 font-mono text-slate-700">
                {diagnostics.lastErrorCode ?? 'None'}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-slate-500">Last Successful Classification</dt>
              <dd className="mt-1 font-mono text-[#0B1F3A] tabular-nums">
                {diagnostics.lastSuccessAt ? formatDateTime(diagnostics.lastSuccessAt) : '—'}
              </dd>
            </div>
          </dl>
        ) : (
          !error && (
            <p className="text-xs text-slate-500">
              {loading ? 'Loading AI diagnostics…' : 'No diagnostics loaded yet.'}
            </p>
          )
        )}

        {smokeError && (
          <div
            role="alert"
            className="mt-5 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800"
          >
            <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{smokeError}</span>
          </div>
        )}

        {smokeResult && (
          <div
            className={`mt-5 rounded-lg border p-4 text-xs ${
              smokeResult.matchesExpected
                ? 'border-emerald-200 bg-emerald-50/70'
                : 'border-amber-200 bg-amber-50/70'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-[#0B1F3A]">
                {smokeResult.matchesExpected ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                )}
                <span>
                  {smokeResult.matchesExpected
                    ? 'Smoke test passed (live Gemini matched expected output)'
                    : smokeResult.ok
                      ? 'Smoke test completed with different output'
                      : 'Smoke test did not complete via Gemini'}
                </span>
              </div>
              <span className="font-mono text-slate-600 tabular-nums">
                {formatDateTime(smokeResult.testedAt)}
              </span>
            </div>

            <p className="mt-2 text-slate-600">
              Test input (not persisted):{' '}
              <strong className="text-slate-800">&ldquo;{SMOKE_TEST_INPUT.subject}&rdquo;</strong>{' '}
              — {SMOKE_TEST_INPUT.description}
            </p>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-slate-200 bg-white p-3">
                <p className="font-semibold text-slate-500">Expected</p>
                <p className="mt-1 font-mono text-[#0B1F3A]">
                  category: {SMOKE_TEST_EXPECTED.category}
                </p>
                <p className="font-mono text-[#0B1F3A]">
                  priority: {SMOKE_TEST_EXPECTED.priority}
                </p>
              </div>
              <div className="rounded-md border border-slate-200 bg-white p-3">
                <p className="font-semibold text-slate-500">Actual</p>
                <p className="mt-1 font-mono text-[#0B1F3A]">
                  category: {smokeResult.actual.category ?? 'null'}
                </p>
                <p className="font-mono text-[#0B1F3A]">
                  priority: {smokeResult.actual.priority ?? 'null'}
                </p>
              </div>
            </div>

            <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 font-mono text-slate-700 tabular-nums">
              <div>source: {smokeResult.source}</div>
              <div>model: {smokeResult.responseModel ?? smokeResult.configuredModel}</div>
              <div>http: {smokeResult.httpStatus ?? '—'}</div>
              <div>latency: {smokeResult.latencyMs}ms</div>
              <div>
                tokens: {smokeResult.inputTokens ?? '—'}/{smokeResult.outputTokens ?? '—'}
              </div>
              <div>schema: {smokeResult.schemaValid ? 'valid' : 'invalid'}</div>
              <div>retries: {smokeResult.retryCount}</div>
              {smokeResult.errorCode && <div>error: {smokeResult.errorCode}</div>}
            </dl>
            {smokeResult.errorMessage && (
              <p className="mt-2 font-medium text-red-700">{smokeResult.errorMessage}</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
