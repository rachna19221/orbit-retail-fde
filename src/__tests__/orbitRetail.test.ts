import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NOT_APPLICABLE_ORDER_ID, RETRY_DELAYS_MS } from '../config/constants';
import { SUPPORT_AGENTS } from '../data/agents';
import { MOCK_ORDERS } from '../data/mockOrders';
import {
  calculateDashboardMetrics,
  calculateOwnerAnalytics,
  evaluateTicketSla,
} from '../domain/metrics';
import { canTransitionStatus } from '../domain/stateMachine';
import { validateCreateTicketInput, validateReplyBody } from '../domain/validation';
import {
  exportTicketsToCsv,
  exportTicketsToJson,
  mapSupabaseError,
  SupabaseTicketRepository,
} from '../storage/supabaseTicketRepository';
import {
  clearTicketDraft,
  readReplyDraft,
  readTicketDraft,
  saveReplyDraft,
  saveTicketDraft,
} from '../storage/draftStorage';
import type { Ticket } from '../types/models';

function buildSampleTicketJson(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ORB-2026-00001',
    submissionId: 'sub-1',
    customerId: 'user-uuid-1',
    customerName: 'Riya Kapoor',
    customerEmail: 'riya@example.com',
    category: 'Refund Status',
    orderId: 'ORD-10004',
    orderDetails: null,
    refundStatus: 'Processing',
    subject: 'Refund status inquiry',
    description: 'Checking progress on my processing refund.',
    status: 'Open',
    assignedAgentId: null,
    adminOwnerId: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    firstResponseAt: null,
    resolvedAt: null,
    version: 1,
    messages: [
      {
        id: 'msg-1',
        authorRole: 'customer',
        authorId: 'user-uuid-1',
        authorName: 'Riya Kapoor',
        body: 'Checking progress on my processing refund.',
        createdAt: '2026-12-19T10:00:00.000Z',
      },
    ],
    activityHistory: [
      {
        id: 'act-1',
        type: 'created',
        actorName: 'Riya Kapoor',
        actorRole: 'customer',
        summary: 'Ticket submitted by Riya Kapoor',
        fromStatus: null,
        toStatus: 'Open',
        timestamp: '2026-12-19T10:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

function createMockSupabase(handlers: {
  rpc?: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  from?: (table: string) => unknown;
}): SupabaseClient {
  return {
    rpc: vi.fn((fn: string, args?: Record<string, unknown>) =>
      handlers.rpc ? handlers.rpc(fn, args) : Promise.resolve({ data: null, error: null })
    ),
    from: vi.fn((table: string) => (handlers.from ? handlers.from(table) : {})),
  } as unknown as SupabaseClient;
}

describe('Orbit Retail Supabase Test Suite', () => {
  it('maintains 11 agents, 30 orders, and 10 refund records in reference catalog', () => {
    expect(SUPPORT_AGENTS).toHaveLength(11);
    expect(MOCK_ORDERS).toHaveLength(30);
    expect(MOCK_ORDERS.filter((o) => o.refund !== null)).toHaveLength(10);
  });

  it('validates conditional Order ID rules, mandatory fields, and reply bodies', () => {
    const loginOk = validateCreateTicketInput({
      submissionId: 'sub-login',
      customerId: 'user-1',
      customerName: 'Riya Kapoor',
      customerEmail: 'riya@example.com',
      category: 'Login Issues',
      orderId: '',
      subject: 'Password reset failing',
      description: 'Reset email link shows expired immediately after opening.',
    });
    expect(loginOk.valid).toBe(true);
    expect(loginOk.normalizedOrderId).toBe(NOT_APPLICABLE_ORDER_ID);

    const refundMissing = validateCreateTicketInput({
      submissionId: 'sub-refund',
      customerId: 'user-1',
      customerName: 'Riya Kapoor',
      customerEmail: 'riya@example.com',
      category: 'Refund Status',
      orderId: '',
      subject: 'Where is refund',
      description: 'Checking on my refund from last week order.',
    });
    expect(refundMissing.valid).toBe(false);
    expect(refundMissing.fieldErrors.orderId).toBeTruthy();

    expect(validateReplyBody('    ').valid).toBe(false);
    expect(validateReplyBody('Thanks, please check again.').valid).toBe(true);
  });

  it('enforces the 3-state ticket lifecycle strictly', () => {
    expect(canTransitionStatus('Open', 'In Progress')).toBe(true);
    expect(canTransitionStatus('In Progress', 'Resolved')).toBe(true);
    expect(canTransitionStatus('Open', 'Resolved')).toBe(false);
    expect(canTransitionStatus('Resolved', 'In Progress')).toBe(false);
    expect(canTransitionStatus('Resolved', 'Resolved')).toBe(false);
  });

  it('maps Supabase errors to actionable non-retryable or retryable AppErrors', () => {
    const missingTable = mapSupabaseError({ code: 'PGRST205', message: 'table not in schema cache' });
    expect(missingTable.code).toBe('STORAGE_UNAVAILABLE');
    expect(missingTable.retryable).toBe(false);

    const denied = mapSupabaseError({ code: '42501', message: 'permission denied' });
    expect(denied.code).toBe('PERMISSION_DENIED');
    expect(denied.retryable).toBe(false);

    const expiredJwt = mapSupabaseError({ code: 'PGRST301', status: 401, message: 'JWT expired' });
    expect(expiredJwt.code).toBe('UNAUTHENTICATED');
    expect(expiredJwt.retryable).toBe(false);

    const duplicate = mapSupabaseError({ code: '23505', message: 'duplicate key value' });
    expect(duplicate.code).toBe('DUPLICATE_SUBMISSION');
    expect(duplicate.retryable).toBe(false);

    const network = mapSupabaseError({ message: 'Failed to fetch' });
    expect(network.code).toBe('TRANSIENT_FAILURE');
    expect(network.retryable).toBe(true);
  });

  it('handles createTicket RPC success, duplicate recovery, and validation errors', async () => {
    const client = createMockSupabase({
      rpc: async (fn, args) => {
        expect(fn).toBe('create_ticket');
        if (args?.p_submission_id === 'sub-dup') {
          return { data: { ok: true, duplicate: true, ticket: buildSampleTicketJson() }, error: null };
        }
        if (args?.p_order_id === 'ORD-99999') {
          return {
            data: {
              ok: false,
              error_code: 'INVALID_ORDER_ID',
              message: 'Order ID not found.',
              field_errors: { orderId: 'Order ID not found.' },
            },
            error: null,
          };
        }
        return { data: { ok: true, duplicate: false, ticket: buildSampleTicketJson() }, error: null };
      },
    });

    const repo = new SupabaseTicketRepository(client);

    const created = await repo.createTicket({
      submissionId: 'sub-1',
      customerName: 'Riya Kapoor',
      customerEmail: 'riya@example.com',
      category: 'Refund Status',
      orderId: 'ORD-10004',
      subject: 'Refund status inquiry',
      description: 'Checking progress on my processing refund.',
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.data.ticket.id).toBe('ORB-2026-00001');
      expect(created.data.duplicate).toBe(false);
    }

    const dup = await repo.createTicket({
      submissionId: 'sub-dup',
      customerName: 'Riya Kapoor',
      customerEmail: 'riya@example.com',
      category: 'Refund Status',
      orderId: 'ORD-10004',
      subject: 'Refund status inquiry',
      description: 'Checking progress on my processing refund.',
    });
    expect(dup.ok).toBe(true);
    if (dup.ok) expect(dup.data.duplicate).toBe(true);

    const badOrder = await repo.createTicket({
      submissionId: 'sub-bad',
      customerName: 'Riya Kapoor',
      customerEmail: 'riya@example.com',
      category: 'Refund Status',
      orderId: 'ORD-99999',
      subject: 'Bad order ID test',
      description: 'Checking behavior when order does not exist.',
    });
    expect(badOrder.ok).toBe(false);
    if (!badOrder.ok) {
      expect(badOrder.error.code).toBe('INVALID_ORDER_ID');
      expect(badOrder.error.fieldErrors?.orderId).toBeTruthy();
    }
  });

  it('supports customer follow-up replies and blocks replies once resolved or conflicting', async () => {
    const client = createMockSupabase({
      rpc: async (fn, args) => {
        expect(fn).toBe('add_customer_reply');
        if (args?.p_expected_version === 1) {
          return {
            data: {
              ok: true,
              ticket: buildSampleTicketJson({
                version: 2,
                messages: [
                  ...buildSampleTicketJson().messages,
                  {
                    id: 'msg-2',
                    authorRole: 'customer',
                    authorId: 'user-uuid-1',
                    authorName: 'Riya Kapoor',
                    body: 'Adding my receipt details.',
                    createdAt: '2026-12-19T10:15:00.000Z',
                  },
                ],
              }),
            },
            error: null,
          };
        }
        if (args?.p_expected_version === 99) {
          return {
            data: {
              ok: false,
              error_code: 'ALREADY_RESOLVED',
              message: 'This ticket is already resolved.',
            },
            error: null,
          };
        }
        return {
          data: {
            ok: false,
            error_code: 'VERSION_CONFLICT',
            message: 'Updated in another tab.',
            conflict_ticket: buildSampleTicketJson({ version: 2 }),
          },
          error: null,
        };
      },
    });

    const repo = new SupabaseTicketRepository(client);
    const okRes = await repo.addCustomerReply('ORB-2026-00001', 'Adding my receipt details.', 1);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.version).toBe(2);
      expect(okRes.data.messages).toHaveLength(2);
    }

    const conflictRes = await repo.addCustomerReply('ORB-2026-00001', 'Stale reply', 0);
    expect(conflictRes.ok).toBe(false);
    if (!conflictRes.ok) {
      expect(conflictRes.error.code).toBe('VERSION_CONFLICT');
      expect(conflictRes.error.conflictTicket?.version).toBe(2);
    }

    const resolvedRes = await repo.addCustomerReply('ORB-2026-00001', 'Too late', 99);
    expect(resolvedRes.ok).toBe(false);
    if (!resolvedRes.ok) expect(resolvedRes.error.code).toBe('ALREADY_RESOLVED');
  });

  it('supports admin claim, reply, and resolve RPCs with clean permission denial mapping', async () => {
    const client = createMockSupabase({
      rpc: async (fn) => {
        if (fn === 'admin_claim_ticket') {
          return {
            data: { ok: true, ticket: buildSampleTicketJson({ status: 'In Progress', version: 2, adminOwnerId: 'admin-1' }) },
            error: null,
          };
        }
        if (fn === 'admin_reply_ticket') {
          return { data: null, error: { code: '42501', message: 'Permission denied: admin access required.' } };
        }
        return {
          data: { ok: true, ticket: buildSampleTicketJson({ status: 'Resolved', version: 3, resolvedAt: '2026-12-19T12:00:00.000Z' }) },
          error: null,
        };
      },
    });

    const repo = new SupabaseTicketRepository(client);
    const claimed = await repo.adminClaimTicket('ORB-2026-00001', 1);
    expect(claimed.ok).toBe(true);
    if (claimed.ok) expect(claimed.data.status).toBe('In Progress');

    const denied = await repo.adminReplyTicket('ORB-2026-00001', 'Hello', 2);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('PERMISSION_DENIED');

    const resolved = await repo.adminResolveTicket('ORB-2026-00001', 'All set!', 2);
    expect(resolved.ok).toBe(true);
    if (resolved.ok) expect(resolved.data.status).toBe('Resolved');
  });

  it('maps PostgREST lookupOrder results whether refunds relation is object or array', async () => {
    const makeClient = (refundsValue: unknown) =>
      createMockSupabase({
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  order_id: 'ORD-10004',
                  order_date: '2026-12-04T16:40:00.000Z',
                  delivery_status: 'Delivered',
                  delivery_date: '2026-12-08T12:10:00.000Z',
                  payment_status: 'Partially Refunded',
                  payment_method: 'Credit Card (Mock)',
                  total_amount: '185.00',
                  currency: 'USD',
                  shipping_city: 'Pune',
                  tracking_number: 'TRK-ORB-88404',
                  items: [],
                  refunds: refundsValue,
                },
                error: null,
              }),
            }),
          }),
        }),
      });

    const refundRow = {
      id: 'REF-50002',
      order_id: 'ORD-10004',
      status: 'Processing',
      amount: '40.00',
      method: 'Original Credit Card',
      initiated_at: '2026-12-10T08:15:00.000Z',
      updated_at: '2026-12-16T14:40:00.000Z',
      expected_by: '2026-12-22T00:00:00.000Z',
      reason: 'Damaged pouch',
    };

    const objRepo = new SupabaseTicketRepository(makeClient(refundRow));
    const objRes = await objRepo.lookupOrder('ord-10004');
    expect(objRes.ok && objRes.data?.refund?.status).toBe('Processing');

    const arrRepo = new SupabaseTicketRepository(makeClient([refundRow]));
    const arrRes = await arrRepo.lookupOrder('ORD-10004');
    expect(arrRes.ok && arrRes.data?.refund?.id).toBe('REF-50002');
  });

  it('retries transient failures up to 3 times with 1s, 2s, 4s delays and skips non-retryable errors', async () => {
    vi.useFakeTimers();
    try {
      const repo = new SupabaseTicketRepository(null);
      let attempts = 0;
      const recordedDelays: number[] = [];

      const promise = repo.executeWithRetry(
        async () => {
          attempts += 1;
          return {
            ok: false as const,
            error: {
              code: 'TRANSIENT_FAILURE' as const,
              message: 'Temporary error',
              retryable: true,
            },
          };
        },
        (_attempt, _max, delayMs) => recordedDelays.push(delayMs)
      );

      await vi.runAllTimersAsync();
      const result = await promise;
      expect(result.ok).toBe(false);
      expect(attempts).toBe(4);
      expect(recordedDelays).toEqual([...RETRY_DELAYS_MS]);

      let nonRetryAttempts = 0;
      await repo.executeWithRetry(async () => {
        nonRetryAttempts += 1;
        return {
          ok: false as const,
          error: { code: 'PERMISSION_DENIED' as const, message: 'Forbidden', retryable: false },
        };
      });
      expect(nonRetryAttempts).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('calculates single-admin dashboard KPIs, SLA alerts, and neutralizes CSV formula injection', () => {
    const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    const tickets: Ticket[] = [
      {
        ...(buildSampleTicketJson({
          id: 'ORB-2026-00001',
          status: 'Open',
          subject: '=SUM(A1:A2)',
          createdAt: '2026-12-19T10:00:00.000Z',
        }) as unknown as Ticket),
      },
      {
        ...(buildSampleTicketJson({
          id: 'ORB-2026-00002',
          status: 'Resolved',
          createdAt: '2026-12-18T10:00:00.000Z',
          firstResponseAt: '2026-12-18T12:00:00.000Z',
          resolvedAt: '2026-12-18T16:00:00.000Z',
          adminOwnerId: 'admin-1',
        }) as unknown as Ticket),
      },
    ];

    const metrics = calculateDashboardMetrics(tickets);
    expect(metrics.total).toBe(2);
    expect(metrics.open).toBe(1);
    expect(metrics.resolved).toBe(1);
    expect(metrics.unassigned).toBe(1);
    expect(metrics.medianFirstResponseHours).toBe(2);

    const analytics = calculateOwnerAnalytics(tickets, [], nowMs);
    expect(analytics.categoryTrends).toHaveLength(9);
    expect(analytics.ageingBuckets).toHaveLength(4);
    expect(analytics.slaBreachedCount).toBe(1);
    expect(evaluateTicketSla(tickets[1], nowMs).state).toBe('met');

    const csv = exportTicketsToCsv(tickets);
    expect(csv).toContain(`"'=SUM(A1:A2)"`);
    const json = JSON.parse(exportTicketsToJson(tickets)) as { count: number };
    expect(json.count).toBe(2);
  });

  it('persists and clears unsubmitted local drafts cleanly', () => {
    saveTicketDraft({
      customerName: 'Riya',
      customerEmail: 'riya@example.com',
      category: 'Order Issues',
      orderId: 'ORD-10001',
      subject: 'Draft subject',
      description: 'Draft text kept locally until confirmed save.',
      submissionId: 'sub-draft-1',
      savedAt: new Date().toISOString(),
    });
    expect(readTicketDraft()?.subject).toBe('Draft subject');
    clearTicketDraft();
    expect(readTicketDraft()).toBeNull();

    saveReplyDraft('cust:ORB-2026-00001', 'Follow-up draft');
    expect(readReplyDraft('cust:ORB-2026-00001')).toBe('Follow-up draft');
    saveReplyDraft('cust:ORB-2026-00001', '');
    expect(readReplyDraft('cust:ORB-2026-00001')).toBe('');
  });
});
