import express, { type Request, type Response } from 'express';
import {
  ALLOWED_AI_CATEGORIES,
  ALLOWED_AI_PRIORITIES,
  isValidTicketId,
  SMOKE_TEST_EXPECTED,
  SMOKE_TEST_INPUT,
  type AiPriority,
  type TicketClassificationHistoryEntry,
  type TicketClassificationRecord,
} from '../src/domain/aiClassification.ts';
import { suggestCategoryFromText } from '../src/domain/categorySuggester.ts';
import {
  evaluatePriorityDecision,
  type PriorityDecisionResult,
} from '../src/domain/priorityEngine.ts';
import type { TicketCategory } from '../src/types/models.ts';
import { loadTicketBusinessContext, type AuthoritativeTicketRow } from './businessContext.ts';
import {
  computeClassificationInputHash,
  defaultGeminiClassifier,
  GeminiTicketClassifier,
  type ServerClassificationResult,
} from './geminiClassifier.ts';
import { createUserRateLimiter, type UserRateLimiter } from './rateLimiter.ts';
import {
  createAuthedSupabaseClient,
  verifySupabaseCaller,
  type AuthenticatedCaller,
} from './supabaseAuth.ts';

export interface AiRoutesDependencies {
  classifier?: GeminiTicketClassifier;
  verifyCaller?: typeof verifySupabaseCaller;
  getAuthedClient?: typeof createAuthedSupabaseClient;
  rateLimiter?: UserRateLimiter;
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (isMissingFunctionError(error)) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    /does not exist|Could not find the table/i.test(error.message ?? '')
  );
}

function isMissingFunctionError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /Could not find the function|function .* does not exist/i.test(error.message ?? '')
  );
}

function mapClassificationRow(row: Record<string, unknown>): TicketClassificationRecord {
  const aiPriority = (row.ai_priority as AiPriority | null) ?? null;
  const overridePriority = (row.admin_override_priority as AiPriority | null) ?? null;
  const storedEffective = (row.effective_priority as AiPriority | null) ?? null;

  return {
    ticketId: String(row.ticket_id),
    originalCustomerCategory: row.original_customer_category as TicketCategory,
    aiCategory: (row.ai_category as TicketCategory | null) ?? null,
    aiPriority,
    effectivePriority: storedEffective ?? overridePriority ?? aiPriority,
    priorityReasonCode: typeof row.priority_reason_code === 'string' ? row.priority_reason_code : null,
    rulesVersion: typeof row.rules_version === 'string' ? row.rules_version : null,
    contextSnapshot:
      row.context_snapshot && typeof row.context_snapshot === 'object'
        ? (row.context_snapshot as TicketClassificationRecord['contextSnapshot'])
        : null,
    reviewRequired: Boolean(row.review_required),
    evaluatedAt: typeof row.evaluated_at === 'string' ? row.evaluated_at : null,
    classificationStatus: row.classification_status as TicketClassificationRecord['classificationStatus'],
    classificationSource: row.classification_source as TicketClassificationRecord['classificationSource'],
    modelName: String(row.model_name ?? ''),
    responseModel: typeof row.response_model === 'string' ? row.response_model : null,
    promptVersion: String(row.prompt_version ?? ''),
    inputHash: String(row.input_hash ?? ''),
    processedAt: typeof row.processed_at === 'string' ? row.processed_at : null,
    latencyMs: typeof row.latency_ms === 'number' ? row.latency_ms : null,
    inputTokens: typeof row.input_tokens === 'number' ? row.input_tokens : null,
    outputTokens: typeof row.output_tokens === 'number' ? row.output_tokens : null,
    retryCount: typeof row.retry_count === 'number' ? row.retry_count : 0,
    errorCode: typeof row.error_code === 'string' ? row.error_code : null,
    adminOverrideCategory: (row.admin_override_category as TicketCategory | null) ?? null,
    adminOverridePriority: overridePriority,
    overrideAt: typeof row.override_at === 'string' ? row.override_at : null,
    overrideUserId: typeof row.override_user_id === 'string' ? row.override_user_id : null,
    classificationVersion:
      typeof row.classification_version === 'number' ? row.classification_version : undefined,
    updatedAt: String(row.updated_at ?? ''),
  };
}

function mapHistoryRow(row: Record<string, unknown>): TicketClassificationHistoryEntry {
  return {
    id: String(row.id),
    ticketId: String(row.ticket_id),
    eventType: row.event_type as TicketClassificationHistoryEntry['eventType'],
    classificationSource: row.classification_source as TicketClassificationHistoryEntry['classificationSource'],
    aiCategory: (row.ai_category as TicketCategory | null) ?? null,
    aiPriority: (row.ai_priority as AiPriority | null) ?? null,
    effectivePriority: (row.effective_priority as AiPriority | null) ?? null,
    priorityReasonCode: typeof row.priority_reason_code === 'string' ? row.priority_reason_code : null,
    rulesVersion: typeof row.rules_version === 'string' ? row.rules_version : null,
    decisionReason: typeof row.decision_reason === 'string' ? row.decision_reason : null,
    reviewRequired: Boolean(row.review_required),
    overrideCategory: (row.override_category as TicketCategory | null) ?? null,
    overridePriority: (row.override_priority as AiPriority | null) ?? null,
    modelName: typeof row.model_name === 'string' ? row.model_name : null,
    responseModel: typeof row.response_model === 'string' ? row.response_model : null,
    promptVersion: typeof row.prompt_version === 'string' ? row.prompt_version : null,
    latencyMs: typeof row.latency_ms === 'number' ? row.latency_ms : null,
    inputTokens: typeof row.input_tokens === 'number' ? row.input_tokens : null,
    outputTokens: typeof row.output_tokens === 'number' ? row.output_tokens : null,
    retryCount: typeof row.retry_count === 'number' ? row.retry_count : 0,
    errorCode: typeof row.error_code === 'string' ? row.error_code : null,
    disposition:
      row.disposition === 'applied' ||
      row.disposition === 'override_preserved' ||
      row.disposition === 'category_override_preserved' ||
      row.disposition === 'priority_override_preserved' ||
      row.disposition === 'stale_ignored'
        ? row.disposition
        : null,
    actorUserId: typeof row.actor_user_id === 'string' ? row.actor_user_id : null,
    createdAt: String(row.created_at ?? ''),
  };
}

export function createAiRouter(deps: AiRoutesDependencies = {}) {
  const router = express.Router();
  const classifier = deps.classifier ?? defaultGeminiClassifier;
  const verifyCaller = deps.verifyCaller ?? verifySupabaseCaller;
  const getAuthedClient = deps.getAuthedClient ?? createAuthedSupabaseClient;
  const rateLimiter = deps.rateLimiter ?? createUserRateLimiter();

  /**
   * Persists strictly through admin_record_ticket_classification_v3 (supabase/004_ai_business_rules.sql).
   * Never silently degrades to legacy V2/V1 RPCs (which would discard business-rule decisions).
   * Always supplies non-null requested_at and expected_version when updating an existing row.
   */
  async function persistAdminClassificationV3(
    client: NonNullable<ReturnType<typeof createAuthedSupabaseClient>>,
    params: {
      ticketId: string;
      originalCategory: string;
      prediction: {
        ok: boolean;
        category: string | null;
        priority: AiPriority | null;
        configuredModel: string;
        responseModel: string | null;
        promptVersion: string;
        inputHash: string;
        latencyMs: number | null;
        inputTokens: number | null;
        outputTokens: number | null;
        retryCount: number;
        errorCode: string | null;
        requestedAt: string;
        source: 'gemini' | 'fallback' | 'manual';
        status: 'completed' | 'fallback' | 'failed';
      };
      decision: PriorityDecisionResult;
      eventType: 'classified' | 'retried' | 'reevaluated' | 'failed';
      existingRowPresent: boolean;
      expectedVersion: number | null;
    }
  ): Promise<
    | { ok: true; disposition: string }
    | {
        ok: false;
        code: 'V3_RPC_MISSING' | 'MISSING_TABLE' | 'CONCURRENCY_PARAM_MISSING' | 'RPC_ERROR';
        error: { code?: string; message?: string } | null;
      }
  > {
    if (!params.prediction.requestedAt) {
      return {
        ok: false,
        code: 'CONCURRENCY_PARAM_MISSING',
        error: { code: '22023', message: 'requestedAt timestamp is required for V3 writes.' },
      };
    }

    if (params.existingRowPresent && params.expectedVersion === null) {
      return {
        ok: false,
        code: 'CONCURRENCY_PARAM_MISSING',
        error: {
          code: '22023',
          message: 'expectedVersion is required when updating an existing classification row.',
        },
      };
    }

    const v3Res = await client.rpc('admin_record_ticket_classification_v3', {
      p_ticket_id: params.ticketId,
      p_original_customer_category: params.originalCategory,
      p_ai_category: params.prediction.category,
      p_ai_priority: params.prediction.priority,
      p_effective_priority: params.decision.effectivePriority,
      p_priority_reason_code: params.decision.priorityReasonCode,
      p_rules_version: params.decision.rulesVersion,
      p_context_snapshot: params.decision.contextSnapshot,
      p_review_required: params.decision.reviewRequired,
      p_decision_reason: params.decision.decisionReason,
      p_evaluated_at: params.decision.evaluatedAt,
      p_classification_status: params.prediction.status,
      p_classification_source: params.prediction.source,
      p_model_name: params.prediction.configuredModel,
      p_response_model: params.prediction.responseModel,
      p_prompt_version: params.prediction.promptVersion,
      p_input_hash: params.prediction.inputHash,
      p_latency_ms: params.prediction.latencyMs,
      p_input_tokens: params.prediction.inputTokens,
      p_output_tokens: params.prediction.outputTokens,
      p_retry_count: params.prediction.retryCount,
      p_error_code: params.prediction.errorCode,
      p_event_type: params.eventType,
      p_expected_version: params.expectedVersion,
      p_requested_at: params.prediction.requestedAt,
    });

    if (!v3Res.error) {
      return {
        ok: true,
        disposition: typeof v3Res.data === 'string' ? v3Res.data : 'applied',
      };
    }

    if (isMissingFunctionError(v3Res.error)) {
      return { ok: false, code: 'V3_RPC_MISSING', error: v3Res.error };
    }

    if (isMissingTableError(v3Res.error)) {
      return { ok: false, code: 'MISSING_TABLE', error: v3Res.error };
    }

    if (v3Res.error.code === '22023') {
      return { ok: false, code: 'CONCURRENCY_PARAM_MISSING', error: v3Res.error };
    }

    return { ok: false, code: 'RPC_ERROR', error: v3Res.error };
  }

  async function requireAuth(req: Request, res: Response): Promise<AuthenticatedCaller | null> {
    const auth = await verifyCaller(req.headers.authorization);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return null;
    }
    return auth.caller;
  }

  async function requireAdmin(req: Request, res: Response): Promise<AuthenticatedCaller | null> {
    const caller = await requireAuth(req, res);
    if (!caller) return null;
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required.' });
      return null;
    }
    return caller;
  }

  /**
   * POST /api/ai/suggest-category (Authenticated customer or admin)
   * Returns category suggestion ONLY. Never returns AI priority to customers.
   */
  router.post('/ai/suggest-category', async (req: Request, res: Response) => {
    const caller = await requireAuth(req, res);
    if (!caller) return;

    const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const skipCache = Boolean(req.body?.forceRefresh);

    if (subject.length > 120 || description.length > 2000) {
      res.status(400).json({ error: 'Subject or description exceeds allowed length.' });
      return;
    }

    if (subject.length + description.length < 5) {
      res.status(200).json({
        category: null,
        ambiguous: false,
        source: 'manual',
        status: 'manual',
        model: classifier.getDiagnostics().configuredModel,
        fromCache: false,
        latencyMs: 0,
        errorCode: null,
      });
      return;
    }

    // Enforce per-user rate limit BEFORE forceRefresh / skipCache can reach Gemini
    const limit = rateLimiter.check(`suggest:${caller.userId}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      const fallback = suggestCategoryFromText({ subject, description });
      res.status(429).json({
        category: fallback.category,
        ambiguous: fallback.ambiguous,
        source: 'fallback',
        status: 'fallback',
        model: classifier.getDiagnostics().configuredModel,
        fromCache: false,
        latencyMs: 0,
        errorCode: 'RATE_LIMITED',
      });
      return;
    }

    const aiResult = await classifier.classify({
      userId: caller.userId,
      subject,
      description,
      skipCache,
      recordPreSubmission: true,
    });

    if (aiResult.ok && aiResult.category) {
      // STRICTLY omit priority from customer response (AC-004)
      res.status(200).json({
        category: aiResult.category,
        ambiguous: false,
        source: 'gemini',
        status: 'completed',
        model: aiResult.responseModel ?? aiResult.configuredModel,
        fromCache: aiResult.fromCache,
        latencyMs: aiResult.latencyMs,
        errorCode: null,
      });
      return;
    }

    // Explicit fallback — NEVER labeled as 'gemini'
    const fallback = suggestCategoryFromText({ subject, description });
    res.status(200).json({
      category: fallback.category,
      ambiguous: fallback.ambiguous,
      source: 'fallback',
      status: 'fallback',
      model: aiResult.configuredModel,
      fromCache: false,
      latencyMs: aiResult.latencyMs,
      errorCode: aiResult.errorCode,
    });
  });

  /**
   * POST /api/ai/attach-classification (Authenticated customer owning the ticket)
   * Ignores any client-provided AI category/priority; persists only trusted server results.
   */
  router.post('/ai/attach-classification', async (req: Request, res: Response) => {
    const caller = await requireAuth(req, res);
    if (!caller) return;

    const ticketId = typeof req.body?.ticketId === 'string' ? req.body.ticketId.trim() : '';

    if (!isValidTicketId(ticketId)) {
      res.status(400).json({ error: 'Valid ticketId (ORB-YYYY-NNNNN+) is required.' });
      return;
    }

    const authedClient = getAuthedClient(caller.accessToken);
    if (!authedClient) {
      res.status(503).json({ persisted: false, status: 'unavailable' });
      return;
    }

    // Verify ownership via RLS on public.tickets
    const { data: ticketRow, error: ticketErr } = await authedClient
      .from('tickets')
      .select('id, user_id, subject, description, category, order_ref_id, order_id, refund_status, created_at')
      .eq('id', ticketId)
      .maybeSingle();

    if (ticketErr || !ticketRow) {
      res.status(404).json({ error: 'Ticket not found or inaccessible.' });
      return;
    }
    if (caller.role !== 'admin' && ticketRow.user_id !== caller.userId) {
      res.status(403).json({ error: 'Not authorized to attach classification to this ticket.' });
      return;
    }

    // Strictly use authoritative DB ticket content — never fall back to client-supplied text
    if (
      typeof ticketRow.subject !== 'string' ||
      !ticketRow.subject.trim() ||
      typeof ticketRow.description !== 'string' ||
      !ticketRow.description.trim() ||
      typeof ticketRow.category !== 'string' ||
      !ALLOWED_AI_CATEGORIES.includes(ticketRow.category as TicketCategory)
    ) {
      res.status(422).json({ error: 'Stored ticket record is incomplete.' });
      return;
    }

    const authoritativeSubject = ticketRow.subject.trim();
    const authoritativeDescription = ticketRow.description.trim();
    const authoritativeCategory = ticketRow.category as TicketCategory;
    const inputHash = computeClassificationInputHash(authoritativeSubject, authoritativeDescription);

    let prediction: ServerClassificationResult | null = classifier.getPreSubmissionPrediction(
      String(ticketRow.user_id),
      inputHash
    );
    if (!prediction) {
      const limit = rateLimiter.check(`attach:${caller.userId}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        // Still attempt to ensure durable pending row exists without failing ticket workflow
        await authedClient.rpc('request_ticket_classification', { p_ticket_id: ticketId });
        res.status(200).json({ persisted: false, status: 'rate_limited_pending' });
        return;
      }
      prediction = await classifier.classify({
        userId: String(ticketRow.user_id),
        subject: authoritativeSubject,
        description: authoritativeDescription,
        recordPreSubmission: false,
      });
    }

    // Admins persist immediately using their own authenticated JWT under RLS/is_admin().
    if (caller.role === 'admin') {
      const [businessContext, existingLookup] = await Promise.all([
        loadTicketBusinessContext(authedClient, ticketRow as AuthoritativeTicketRow),
        authedClient
          .from('ticket_classifications')
          .select('classification_version, classification_status, processed_at, admin_override_priority')
          .eq('ticket_id', ticketId)
          .maybeSingle(),
      ]);

      const existingRow = existingLookup.data as Record<string, unknown> | null;
      const existingRowPresent = Boolean(existingRow);
      const expectedVersion =
        typeof existingRow?.classification_version === 'number'
          ? existingRow.classification_version
          : null;
      const adminOverridePriority =
        (existingRow?.admin_override_priority as AiPriority | null) ?? null;

      const decision = evaluatePriorityDecision({
        context: businessContext,
        geminiPriority: prediction.ok ? prediction.priority : null,
        geminiAvailable: prediction.ok,
        adminOverridePriority,
      });

      const persistRes = await persistAdminClassificationV3(authedClient, {
        ticketId,
        originalCategory: authoritativeCategory,
        prediction: {
          ok: prediction.ok,
          category: prediction.ok ? prediction.category : null,
          priority: prediction.ok ? prediction.priority : null,
          configuredModel: prediction.configuredModel,
          responseModel: prediction.responseModel,
          promptVersion: prediction.promptVersion,
          inputHash: prediction.inputHash,
          latencyMs: prediction.latencyMs,
          inputTokens: prediction.inputTokens,
          outputTokens: prediction.outputTokens,
          retryCount: prediction.retryCount,
          errorCode: prediction.errorCode,
          requestedAt: prediction.requestedAt,
          source: prediction.ok ? 'gemini' : 'fallback',
          status: prediction.ok ? 'completed' : 'failed',
        },
        decision,
        eventType: prediction.ok ? 'classified' : 'failed',
        existingRowPresent,
        expectedVersion,
      });

      if (!persistRes.ok) {
        if (persistRes.code === 'V3_RPC_MISSING') {
          // Retain prediction for safe reprocessing once migration 004 is applied
          classifier.storePendingTicketPrediction(ticketId, authoritativeCategory, prediction);
          res.status(503).json({
            persisted: false,
            code: 'V3_RPC_MISSING',
            retryable: true,
            error:
              'Classification V3 RPC is unavailable. Apply supabase/004_ai_business_rules.sql to persist business-rule decisions.',
          });
          return;
        }
        if (persistRes.code === 'CONCURRENCY_PARAM_MISSING') {
          res.status(409).json({
            persisted: false,
            code: 'CONCURRENCY_PARAM_MISSING',
            retryable: true,
            error: 'Missing concurrency metadata for classification update. Reload and retry.',
          });
          return;
        }
        res.status(200).json({
          persisted: false,
          status: persistRes.code === 'MISSING_TABLE' ? 'migration_pending' : 'error',
        });
        return;
      }

      classifier.clearPendingTicketPrediction(ticketId);
      res.status(200).json({
        persisted: true,
        status: 'completed',
        disposition: persistRes.disposition,
      });
      return;
    }

    // Least-privilege customer path (NO service_role key):
    // 1. Buffer the verified server-side prediction in memory for admin-session sync.
    //    Never return ai_priority to the customer.
    classifier.storePendingTicketPrediction(ticketId, authoritativeCategory, prediction);

    // 2. Call the narrowly scoped customer RPC accepting ONLY ticket_id (no AI fields).
    const { error: queueErr } = await authedClient.rpc('request_ticket_classification', {
      p_ticket_id: ticketId,
    });

    if (queueErr && isMissingTableError(queueErr)) {
      res.status(200).json({ persisted: false, status: 'migration_pending' });
      return;
    }

    res.status(200).json({
      persisted: false,
      status: 'pending_admin_sync',
    });
  });

  /**
   * GET /api/admin/ai/diagnostics (Admin only)
   */
  router.get('/admin/ai/diagnostics', async (req: Request, res: Response) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    const base = classifier.getDiagnostics();
    let persistenceStatus: 'ready' | 'migration_pending' | 'admin_token_only' | 'unknown' =
      'unknown';

    const authedClient = getAuthedClient(caller.accessToken);
    if (authedClient) {
      const { error } = await authedClient
        .from('ticket_classifications')
        .select('ticket_id', { head: true, count: 'exact' });
      if (!error) {
        persistenceStatus = 'admin_token_only';
      } else if (isMissingTableError(error)) {
        persistenceStatus = 'migration_pending';
      }
    }

    res.status(200).json({
      ...base,
      persistenceStatus,
    });
  });

  /**
   * GET /api/admin/ai/pending (Admin only)
   * Lists durable pending classification requests directly from PostgreSQL for recovery.
   */
  router.get('/admin/ai/pending', async (req: Request, res: Response) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    const client = getAuthedClient(caller.accessToken);
    if (!client) {
      res.status(503).json({ error: 'Database unavailable.' });
      return;
    }

    const { data, error } = await client
      .from('ticket_classifications')
      .select('ticket_id, original_customer_category, classification_status, updated_at')
      .eq('classification_status', 'pending')
      .order('updated_at', { ascending: true })
      .limit(50);

    if (isMissingTableError(error)) {
      res.status(200).json({ migrationPending: true, pending: [] });
      return;
    }
    if (error) {
      res.status(503).json({ error: 'Unable to fetch pending classifications.' });
      return;
    }

    res.status(200).json({
      migrationPending: false,
      pending: (data ?? []).map((row) => ({
        ticketId: String(row.ticket_id),
        originalCustomerCategory: row.original_customer_category,
        status: row.classification_status,
        updatedAt: String(row.updated_at ?? ''),
      })),
    });
  });

  /**
   * POST /api/admin/ai/smoke-test (Admin only)
   * Executes a live Gemini call with the synthetic spec payload; never persists a ticket.
   */
  router.post('/admin/ai/smoke-test', async (req: Request, res: Response) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    const limit = rateLimiter.check(`smoke:${caller.userId}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({ error: 'Smoke test rate limit exceeded. Please wait briefly.' });
      return;
    }

    const result = await classifier.classify({
      userId: caller.userId,
      subject: SMOKE_TEST_INPUT.subject,
      description: SMOKE_TEST_INPUT.description,
      skipCache: true,
      recordPreSubmission: false,
      syntheticTest: true,
    });

    const matchesExpected =
      result.ok &&
      result.category === SMOKE_TEST_EXPECTED.category &&
      result.priority === SMOKE_TEST_EXPECTED.priority;

    res.status(200).json({
      ok: result.ok,
      expected: SMOKE_TEST_EXPECTED,
      actual: {
        category: result.category,
        priority: result.priority,
      },
      matchesExpected,
      source: result.source,
      configuredModel: result.configuredModel,
      responseModel: result.responseModel,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      schemaValid: result.schemaValid,
      retryCount: result.retryCount,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      testedAt: result.processedAt,
    });
  });

  /**
   * GET /api/admin/tickets/:ticketId/classification (Admin only)
   */
  router.get('/admin/tickets/:ticketId/classification', async (req: Request, res: Response) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    const ticketId = decodeURIComponent(req.params.ticketId ?? '').trim();
    if (!isValidTicketId(ticketId)) {
      res.status(400).json({ error: 'Valid ticketId (ORB-YYYY-NNNNN+) is required.' });
      return;
    }

    const client = getAuthedClient(caller.accessToken);
    if (!client) {
      res.status(503).json({ error: 'Database unavailable.' });
      return;
    }

    const [classRes, historyRes] = await Promise.all([
      client.from('ticket_classifications').select('*').eq('ticket_id', ticketId).maybeSingle(),
      client
        .from('ticket_classification_history')
        .select('*')
        .eq('ticket_id', ticketId)
        .order('created_at', { ascending: false })
        .limit(25),
    ]);

    if (isMissingTableError(classRes.error) || isMissingTableError(historyRes.error)) {
      res.status(200).json({
        migrationPending: true,
        classification: null,
        history: [],
      });
      return;
    }

    if (classRes.error || historyRes.error) {
      res.status(503).json({ error: 'Failed to load classification details.' });
      return;
    }

    // If a verified server prediction is buffered for this ticket and the DB record is
    // absent or still pending, persist it now using the admin's own authenticated JWT.
    let currentRow = classRes.data as Record<string, unknown> | null;
    let currentHistory = (historyRes.data ?? []) as Array<Record<string, unknown>>;
    const pendingPrediction = classifier.getPendingTicketPrediction(ticketId);
    const needsSync = !currentRow || currentRow.classification_status === 'pending';

    if (pendingPrediction && needsSync) {
      const { result, originalCategory } = pendingPrediction;
      const existingRowPresent = Boolean(currentRow);
      const expectedVersion =
        typeof currentRow?.classification_version === 'number'
          ? currentRow.classification_version
          : null;
      const adminOverridePriority =
        (currentRow?.admin_override_priority as AiPriority | null) ?? null;

      const { data: ticketRow } = await client
        .from('tickets')
        .select('id, user_id, category, subject, description, order_ref_id, order_id, refund_status, created_at')
        .eq('id', ticketId)
        .maybeSingle();

      if (ticketRow) {
        const businessContext = await loadTicketBusinessContext(
          client,
          ticketRow as AuthoritativeTicketRow
        );
        const decision = evaluatePriorityDecision({
          context: businessContext,
          geminiPriority: result.ok ? result.priority : null,
          geminiAvailable: result.ok,
          adminOverridePriority,
        });

        const syncRes = await persistAdminClassificationV3(client, {
          ticketId,
          originalCategory: String(currentRow?.original_customer_category ?? originalCategory),
          prediction: {
            ok: result.ok,
            category: result.ok ? result.category : null,
            priority: result.ok ? result.priority : null,
            configuredModel: result.configuredModel,
            responseModel: result.responseModel,
            promptVersion: result.promptVersion,
            inputHash: result.inputHash,
            latencyMs: result.latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            retryCount: result.retryCount,
            errorCode: result.errorCode,
            requestedAt: result.requestedAt,
            source: result.ok ? 'gemini' : 'fallback',
            status: result.ok ? 'completed' : 'failed',
          },
          decision,
          eventType: result.ok ? 'classified' : 'failed',
          existingRowPresent,
          expectedVersion,
        });

        if (syncRes.ok) {
          classifier.clearPendingTicketPrediction(ticketId);
          const [refreshedClass, refreshedHistory] = await Promise.all([
            client.from('ticket_classifications').select('*').eq('ticket_id', ticketId).maybeSingle(),
            client
              .from('ticket_classification_history')
              .select('*')
              .eq('ticket_id', ticketId)
              .order('created_at', { ascending: false })
              .limit(25),
          ]);
          if (!refreshedClass.error) {
            currentRow = refreshedClass.data as Record<string, unknown> | null;
          }
          if (!refreshedHistory.error) {
            currentHistory = (refreshedHistory.data ?? []) as Array<Record<string, unknown>>;
          }
        }
        // On V3_RPC_MISSING, retain pendingPrediction for safe reprocessing (never silently discard)
      }
    }

    res.status(200).json({
      migrationPending: false,
      classification: currentRow ? mapClassificationRow(currentRow) : null,
      history: currentHistory.map((row) => mapHistoryRow(row)),
    });
  });

  /**
   * POST /api/admin/tickets/:ticketId/classification/retry (Admin only)
   */
  router.post(
    '/admin/tickets/:ticketId/classification/retry',
    async (req: Request, res: Response) => {
      const caller = await requireAdmin(req, res);
      if (!caller) return;

      const ticketId = decodeURIComponent(req.params.ticketId ?? '').trim();
      if (!isValidTicketId(ticketId)) {
        res.status(400).json({ error: 'Valid ticketId (ORB-YYYY-NNNNN+) is required.' });
        return;
      }

      const limit = rateLimiter.check(`retry:${caller.userId}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        res.status(429).json({ error: 'Retry rate limit exceeded. Please wait briefly.' });
        return;
      }

      const client = getAuthedClient(caller.accessToken);
      if (!client) {
        res.status(503).json({ error: 'Database unavailable.' });
        return;
      }

      const [ticketLookup, currentClassLookup] = await Promise.all([
        client
          .from('tickets')
          .select('id, user_id, category, subject, description, order_ref_id, order_id, refund_status, created_at')
          .eq('id', ticketId)
          .maybeSingle(),
        client
          .from('ticket_classifications')
          .select('classification_version, classification_status, processed_at, admin_override_priority')
          .eq('ticket_id', ticketId)
          .maybeSingle(),
      ]);

      const { data: ticketRow, error: ticketErr } = ticketLookup;
      if (ticketErr || !ticketRow) {
        res.status(404).json({ error: 'Ticket not found.' });
        return;
      }

      const existingRow = currentClassLookup.data as Record<string, unknown> | null;
      const existingRowPresent = Boolean(existingRow);
      const expectedVersion =
        typeof existingRow?.classification_version === 'number'
          ? existingRow.classification_version
          : null;
      const adminOverridePriority =
        (existingRow?.admin_override_priority as AiPriority | null) ?? null;

      // Record first manual classification as 'classified' and subsequent runs as 'retried'
      const isFirstClassification =
        !existingRow ||
        !existingRow.processed_at ||
        existingRow.classification_status === 'pending';
      const eventType: 'classified' | 'retried' = isFirstClassification
        ? 'classified'
        : 'retried';

      const [businessContext, prediction] = await Promise.all([
        loadTicketBusinessContext(client, ticketRow as AuthoritativeTicketRow),
        classifier.classify({
          userId: String(ticketRow.user_id),
          subject: String(ticketRow.subject),
          description: String(ticketRow.description),
          skipCache: true,
          recordPreSubmission: false,
        }),
      ]);

      const decision = evaluatePriorityDecision({
        context: businessContext,
        geminiPriority: prediction.ok ? prediction.priority : null,
        geminiAvailable: prediction.ok,
        adminOverridePriority,
      });

      const persistRes = await persistAdminClassificationV3(client, {
        ticketId,
        originalCategory: String(ticketRow.category),
        prediction: {
          ok: prediction.ok,
          category: prediction.ok ? prediction.category : null,
          priority: prediction.ok ? prediction.priority : null,
          configuredModel: prediction.configuredModel,
          responseModel: prediction.responseModel,
          promptVersion: prediction.promptVersion,
          inputHash: prediction.inputHash,
          latencyMs: prediction.latencyMs,
          inputTokens: prediction.inputTokens,
          outputTokens: prediction.outputTokens,
          retryCount: prediction.retryCount,
          errorCode: prediction.errorCode,
          requestedAt: prediction.requestedAt,
          source: prediction.ok ? 'gemini' : 'fallback',
          status: prediction.ok ? 'completed' : 'failed',
        },
        decision,
        eventType,
        existingRowPresent,
        expectedVersion,
      });

      if (!persistRes.ok) {
        if (persistRes.code === 'MISSING_TABLE') {
          res.status(200).json({
            migrationPending: true,
            prediction,
            decision,
          });
          return;
        }
        if (persistRes.code === 'V3_RPC_MISSING') {
          classifier.storePendingTicketPrediction(
            ticketId,
            ticketRow.category as TicketCategory,
            prediction
          );
          res.status(503).json({
            error:
              'Classification V3 RPC is unavailable. Apply supabase/004_ai_business_rules.sql before saving classifications.',
            code: 'V3_RPC_MISSING',
            retryable: true,
            persisted: false,
          });
          return;
        }
        if (persistRes.code === 'CONCURRENCY_PARAM_MISSING') {
          res.status(409).json({
            error: 'Missing concurrency metadata for classification update. Reload and retry.',
            code: 'CONCURRENCY_PARAM_MISSING',
            retryable: true,
          });
          return;
        }
        res.status(503).json({ error: 'Classification ran but could not be saved.' });
        return;
      }

      const [classRes, historyRes] = await Promise.all([
        client.from('ticket_classifications').select('*').eq('ticket_id', ticketId).maybeSingle(),
        client
          .from('ticket_classification_history')
          .select('*')
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: false })
          .limit(25),
      ]);

      res.status(200).json({
        migrationPending: false,
        disposition: persistRes.disposition,
        prediction,
        decision,
        classification: classRes.data
          ? mapClassificationRow(classRes.data as Record<string, unknown>)
          : null,
        history: (historyRes.data ?? []).map((row) => mapHistoryRow(row as Record<string, unknown>)),
      });
    }
  );

  /**
   * POST /api/admin/tickets/:ticketId/classification/reevaluate (Admin only)
   * Reevaluates an existing classification using stored AI predictions + current authoritative
   * business context. Consumes ZERO Gemini API quota.
   */
  router.post(
    '/admin/tickets/:ticketId/classification/reevaluate',
    async (req: Request, res: Response) => {
      const caller = await requireAdmin(req, res);
      if (!caller) return;

      const ticketId = decodeURIComponent(req.params.ticketId ?? '').trim();
      if (!isValidTicketId(ticketId)) {
        res.status(400).json({ error: 'Valid ticketId (ORB-YYYY-NNNNN+) is required.' });
        return;
      }

      const limit = rateLimiter.check(`reevaluate:${caller.userId}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        res.status(429).json({ error: 'Reevaluation rate limit exceeded. Please wait briefly.' });
        return;
      }

      const client = getAuthedClient(caller.accessToken);
      if (!client) {
        res.status(503).json({ error: 'Database unavailable.' });
        return;
      }

      const [ticketLookup, classLookup] = await Promise.all([
        client
          .from('tickets')
          .select('id, user_id, category, subject, description, order_ref_id, order_id, refund_status, created_at')
          .eq('id', ticketId)
          .maybeSingle(),
        client
          .from('ticket_classifications')
          .select('*')
          .eq('ticket_id', ticketId)
          .maybeSingle(),
      ]);

      if (ticketLookup.error || !ticketLookup.data) {
        res.status(404).json({ error: 'Ticket not found.' });
        return;
      }

      if (isMissingTableError(classLookup.error)) {
        res.status(503).json({
          error: 'AI classification tables are not installed yet.',
          code: 'MISSING_TABLE',
          retryable: true,
        });
        return;
      }

      const stored = classLookup.data as Record<string, unknown> | null;
      if (classLookup.error || !stored) {
        res.status(404).json({
          error: 'No existing classification record to reevaluate.',
        });
        return;
      }

      const expectedVersion =
        typeof stored.classification_version === 'number'
          ? stored.classification_version
          : null;
      const storedAiCategory = (stored.ai_category as string | null) ?? null;
      const storedAiPriority = (stored.ai_priority as AiPriority | null) ?? null;
      const adminOverridePriority =
        (stored.admin_override_priority as AiPriority | null) ?? null;
      const requestedAt = new Date().toISOString();

      const businessContext = await loadTicketBusinessContext(
        client,
        ticketLookup.data as AuthoritativeTicketRow,
        requestedAt
      );

      const decision = evaluatePriorityDecision({
        context: businessContext,
        geminiPriority: storedAiPriority,
        geminiAvailable: storedAiPriority !== null,
        adminOverridePriority,
      });

      const persistRes = await persistAdminClassificationV3(client, {
        ticketId,
        originalCategory: String(stored.original_customer_category ?? ticketLookup.data.category),
        prediction: {
          ok: storedAiPriority !== null,
          category: storedAiCategory,
          priority: storedAiPriority,
          configuredModel: String(stored.model_name ?? classifier.getDiagnostics().configuredModel),
          responseModel: typeof stored.response_model === 'string' ? stored.response_model : null,
          promptVersion: String(stored.prompt_version ?? 'v1.0.0'),
          inputHash: String(stored.input_hash ?? ''),
          latencyMs: typeof stored.latency_ms === 'number' ? stored.latency_ms : null,
          inputTokens: typeof stored.input_tokens === 'number' ? stored.input_tokens : null,
          outputTokens: typeof stored.output_tokens === 'number' ? stored.output_tokens : null,
          retryCount: typeof stored.retry_count === 'number' ? stored.retry_count : 0,
          errorCode: typeof stored.error_code === 'string' ? stored.error_code : null,
          requestedAt,
          source: (stored.classification_source as 'gemini' | 'fallback' | 'manual') ?? 'manual',
          status:
            stored.classification_status === 'completed' ||
            stored.classification_status === 'fallback' ||
            stored.classification_status === 'failed'
              ? stored.classification_status
              : storedAiPriority !== null
                ? 'completed'
                : 'failed',
        },
        decision,
        eventType: 'reevaluated',
        existingRowPresent: true,
        expectedVersion,
      });

      if (!persistRes.ok) {
        if (persistRes.code === 'V3_RPC_MISSING') {
          res.status(503).json({
            error:
              'Classification V3 RPC is unavailable. Apply supabase/004_ai_business_rules.sql before reevaluating.',
            code: 'V3_RPC_MISSING',
            retryable: true,
            persisted: false,
          });
          return;
        }
        if (persistRes.code === 'CONCURRENCY_PARAM_MISSING') {
          res.status(409).json({
            error: 'Missing concurrency metadata for reevaluation. Reload and retry.',
            code: 'CONCURRENCY_PARAM_MISSING',
            retryable: true,
          });
          return;
        }
        res.status(503).json({ error: 'Unable to save reevaluated classification.' });
        return;
      }

      const [classRes, historyRes] = await Promise.all([
        client.from('ticket_classifications').select('*').eq('ticket_id', ticketId).maybeSingle(),
        client
          .from('ticket_classification_history')
          .select('*')
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: false })
          .limit(25),
      ]);

      res.status(200).json({
        migrationPending: false,
        disposition: persistRes.disposition,
        decision,
        classification: classRes.data
          ? mapClassificationRow(classRes.data as Record<string, unknown>)
          : null,
        history: (historyRes.data ?? []).map((row) => mapHistoryRow(row as Record<string, unknown>)),
      });
    }
  );

  /**
   * POST /api/admin/tickets/:ticketId/classification/override (Admin only)
   */
  router.post(
    '/admin/tickets/:ticketId/classification/override',
    async (req: Request, res: Response) => {
      const caller = await requireAdmin(req, res);
      if (!caller) return;

      const ticketId = decodeURIComponent(req.params.ticketId ?? '').trim();
      if (!isValidTicketId(ticketId)) {
        res.status(400).json({ error: 'Valid ticketId (ORB-YYYY-NNNNN+) is required.' });
        return;
      }
      const overrideCategory =
        typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      const overridePriority =
        typeof req.body?.priority === 'string' ? req.body.priority.trim().toUpperCase() : '';

      if (
        overrideCategory &&
        !ALLOWED_AI_CATEGORIES.includes(overrideCategory as TicketCategory)
      ) {
        res.status(400).json({ error: 'Unsupported category override.' });
        return;
      }
      if (
        overridePriority &&
        !ALLOWED_AI_PRIORITIES.includes(overridePriority as AiPriority)
      ) {
        res.status(400).json({ error: 'Priority override must be P0, P1, P2, or P3.' });
        return;
      }
      if (!overrideCategory && !overridePriority) {
        res.status(400).json({ error: 'Provide a category or priority override.' });
        return;
      }

      const client = getAuthedClient(caller.accessToken);
      if (!client) {
        res.status(503).json({ error: 'Database unavailable.' });
        return;
      }

      const { error: rpcErr } = await client.rpc('admin_override_ticket_classification', {
        p_ticket_id: ticketId,
        p_override_category: overrideCategory || null,
        p_override_priority: overridePriority || null,
      });

      if (isMissingTableError(rpcErr)) {
        res.status(409).json({
          error: 'AI classification migration (supabase/002_ai_classification.sql) is not installed yet.',
          migrationPending: true,
        });
        return;
      }
      if (rpcErr) {
        res.status(503).json({ error: 'Unable to save override.' });
        return;
      }

      const [classRes, historyRes] = await Promise.all([
        client.from('ticket_classifications').select('*').eq('ticket_id', ticketId).maybeSingle(),
        client
          .from('ticket_classification_history')
          .select('*')
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: false })
          .limit(25),
      ]);

      res.status(200).json({
        migrationPending: false,
        classification: classRes.data
          ? mapClassificationRow(classRes.data as Record<string, unknown>)
          : null,
        history: (historyRes.data ?? []).map((row) => mapHistoryRow(row as Record<string, unknown>)),
      });
    }
  );

  return router;
}
