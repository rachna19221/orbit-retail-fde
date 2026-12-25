import type { SupabaseClient } from '@supabase/supabase-js';
import { MAX_AUTO_RETRIES, RETRY_DELAYS_MS } from '../config/constants';
import { supabase as defaultSupabaseClient } from '../lib/supabaseClient';
import type {
  AppError,
  AppErrorCode,
  ConversationMessage,
  CreateTicketInput,
  Order,
  OrderItem,
  Refund,
  RefundStatus,
  Ticket,
  TicketActivity,
  TicketActivityType,
  TicketCategory,
  TicketStatus,
} from '../types/models';

export type RepoResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

interface RpcTicketEnvelope {
  ok: boolean;
  duplicate?: boolean;
  error_code?: string;
  message?: string;
  field_errors?: Record<string, string>;
  ticket?: Record<string, unknown>;
  conflict_ticket?: Record<string, unknown>;
}

interface RawOrderRow {
  order_id: string;
  order_date: string;
  delivery_status: Order['deliveryStatus'];
  delivery_date: string | null;
  payment_status: Order['paymentStatus'];
  payment_method: string;
  total_amount: number | string;
  currency: string;
  shipping_city: string;
  tracking_number: string | null;
  items: OrderItem[] | null;
  refunds?: RawRefundRow | RawRefundRow[] | null;
}

interface RawRefundRow {
  id: string;
  order_id: string;
  status: RefundStatus;
  amount: number | string;
  method: string;
  initiated_at: string | null;
  updated_at: string;
  expected_by: string | null;
  reason: string;
}

interface RawTicketRow {
  id: string;
  submission_id: string;
  user_id: string;
  customer_name: string;
  customer_email: string;
  category: TicketCategory;
  order_id: string;
  order_details: Ticket['orderDetails'];
  refund_status: RefundStatus | null;
  subject: string;
  description: string;
  status: TicketStatus;
  admin_owner_id: string | null;
  created_at: string;
  updated_at: string;
  first_response_at: string | null;
  resolved_at: string | null;
  version: number;
  ticket_messages?: Array<{
    id: string;
    author_id: string;
    author_role: string;
    author_name: string;
    body: string;
    created_at: string;
  }>;
  ticket_activity?: Array<{
    id: string;
    type: string;
    actor_name: string;
    actor_role: string;
    summary: string;
    from_status: TicketStatus | null;
    to_status: TicketStatus | null;
    created_at: string;
  }>;
}

function mapRole(role: string): ConversationMessage['authorRole'] {
  if (role === 'admin' || role === 'agent') return 'agent';
  if (role === 'system') return 'system';
  return 'customer';
}

function mapActivityType(type: string): TicketActivityType {
  if (type === 'customer_replied' || type === 'admin_replied' || type === 'replied') {
    return 'replied';
  }
  if (type === 'created' || type === 'claimed' || type === 'resolved') {
    return type;
  }
  return 'replied';
}

function mapTicketFromJson(raw: Record<string, unknown>): Ticket {
  const messages = Array.isArray(raw.messages)
    ? (raw.messages as Array<Record<string, unknown>>).map(
        (m): ConversationMessage => ({
          id: String(m.id ?? ''),
          authorRole: mapRole(String(m.authorRole ?? 'customer')),
          authorId: String(m.authorId ?? ''),
          authorName: String(m.authorName ?? 'Orbit Retail Support'),
          body: String(m.body ?? ''),
          createdAt: String(m.createdAt ?? new Date().toISOString()),
        })
      )
    : [];

  const activityHistory = Array.isArray(raw.activityHistory)
    ? (raw.activityHistory as Array<Record<string, unknown>>).map(
        (a): TicketActivity => ({
          id: String(a.id ?? ''),
          type: mapActivityType(String(a.type ?? 'replied')),
          actorName: String(a.actorName ?? ''),
          actorRole: mapRole(String(a.actorRole ?? 'system')),
          summary: String(a.summary ?? ''),
          fromStatus: (a.fromStatus as TicketStatus | null) ?? null,
          toStatus: (a.toStatus as TicketStatus | null) ?? null,
          timestamp: String(a.timestamp ?? new Date().toISOString()),
        })
      )
    : [];

  return {
    id: String(raw.id ?? ''),
    submissionId: String(raw.submissionId ?? ''),
    customerId: String(raw.customerId ?? ''),
    customerName: String(raw.customerName ?? ''),
    customerEmail: String(raw.customerEmail ?? ''),
    category: raw.category as TicketCategory,
    orderId: String(raw.orderId ?? 'Not Applicable'),
    orderDetails: (raw.orderDetails as Ticket['orderDetails']) ?? null,
    refundStatus: (raw.refundStatus as RefundStatus | null) ?? null,
    subject: String(raw.subject ?? ''),
    description: String(raw.description ?? ''),
    status: (raw.status as TicketStatus) ?? 'Open',
    assignedAgentId: null,
    adminOwnerId: raw.adminOwnerId ? String(raw.adminOwnerId) : null,
    messages,
    activityHistory,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    updatedAt: String(raw.updatedAt ?? new Date().toISOString()),
    firstResponseAt: raw.firstResponseAt ? String(raw.firstResponseAt) : null,
    resolvedAt: raw.resolvedAt ? String(raw.resolvedAt) : null,
    version: typeof raw.version === 'number' ? raw.version : 1,
  };
}

function mapTicketFromRow(row: RawTicketRow): Ticket {
  const messages: ConversationMessage[] = [...(row.ticket_messages ?? [])]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .map((m) => ({
      id: m.id,
      authorRole: mapRole(m.author_role),
      authorId: m.author_id,
      authorName: m.author_name,
      body: m.body,
      createdAt: m.created_at,
    }));

  const activityHistory: TicketActivity[] = [...(row.ticket_activity ?? [])]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .map((a) => ({
      id: a.id,
      type: mapActivityType(a.type),
      actorName: a.actor_name,
      actorRole: mapRole(a.actor_role),
      summary: a.summary,
      fromStatus: a.from_status,
      toStatus: a.to_status,
      timestamp: a.created_at,
    }));

  return {
    id: row.id,
    submissionId: row.submission_id,
    customerId: row.user_id,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    category: row.category,
    orderId: row.order_id,
    orderDetails: row.order_details ?? null,
    refundStatus: row.refund_status ?? null,
    subject: row.subject,
    description: row.description,
    status: row.status,
    assignedAgentId: null,
    adminOwnerId: row.admin_owner_id ?? null,
    messages,
    activityHistory,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    firstResponseAt: row.first_response_at ?? null,
    resolvedAt: row.resolved_at ?? null,
    version: row.version,
  };
}

function mapOrderFromRow(row: RawOrderRow): Order {
  const rawRefund = Array.isArray(row.refunds) ? row.refunds[0] ?? null : row.refunds ?? null;
  const refund: Refund | null = rawRefund
    ? {
        id: rawRefund.id,
        orderId: rawRefund.order_id,
        status: rawRefund.status,
        amount: Number(rawRefund.amount),
        method: rawRefund.method,
        initiatedAt: rawRefund.initiated_at,
        updatedAt: rawRefund.updated_at,
        expectedBy: rawRefund.expected_by,
        reason: rawRefund.reason,
      }
    : null;

  return {
    orderId: row.order_id,
    orderDate: row.order_date,
    deliveryStatus: row.delivery_status,
    deliveryDate: row.delivery_date,
    paymentStatus: row.payment_status,
    paymentMethod: row.payment_method,
    totalAmount: Number(row.total_amount),
    currency: row.currency,
    shippingCity: row.shipping_city,
    trackingNumber: row.tracking_number,
    items: Array.isArray(row.items) ? row.items : [],
    refund,
  };
}

function normalizeRpcErrorCode(code: string | undefined): AppErrorCode {
  switch (code) {
    case 'VALIDATION_ERROR':
    case 'INVALID_ORDER_ID':
    case 'DUPLICATE_SUBMISSION':
    case 'PERMISSION_DENIED':
    case 'VERSION_CONFLICT':
    case 'INVALID_TRANSITION':
    case 'ALREADY_RESOLVED':
    case 'NOT_FOUND':
    case 'UNAUTHENTICATED':
      return code;
    default:
      return 'TRANSIENT_FAILURE';
  }
}

export function mapSupabaseError(err: {
  code?: string;
  message?: string;
  details?: string;
  status?: number;
}): AppError {
  const code = err.code ?? '';
  const msg = err.message ?? 'Unable to complete the database request.';

  if (code === 'PGRST205' || code === '42P01' || /schema cache/i.test(msg)) {
    return {
      code: 'STORAGE_UNAVAILABLE',
      message:
        'Database tables are not set up yet. Run supabase/schema.sql and supabase/seed.sql in your Supabase SQL Editor.',
      retryable: false,
    };
  }

  if (code === 'PGRST202') {
    return {
      code: 'STORAGE_UNAVAILABLE',
      message:
        'Database functions are missing. Run supabase/schema.sql in your Supabase SQL Editor to install the Orbit Retail RPCs.',
      retryable: false,
    };
  }

  if (code === '42501' || err.status === 403) {
    return {
      code: 'PERMISSION_DENIED',
      message: msg || 'You do not have permission to perform this action.',
      retryable: false,
    };
  }

  if (code === 'PGRST301' || err.status === 401 || /JWT/i.test(msg)) {
    return {
      code: 'UNAUTHENTICATED',
      message: 'Your session has expired. Please sign in again to continue.',
      retryable: false,
    };
  }

  if (code === '23505') {
    return {
      code: 'DUPLICATE_SUBMISSION',
      message: 'A record with this reference already exists.',
      retryable: false,
    };
  }

  if (code === '23514' || code === '22P02') {
    return {
      code: 'VALIDATION_ERROR',
      message: msg,
      retryable: false,
    };
  }

  if (
    /failed to fetch|network|timeout|abort|connection/i.test(msg) ||
    (typeof err.status === 'number' && err.status >= 500)
  ) {
    return {
      code: 'TRANSIENT_FAILURE',
      message: 'Connection to the database was interrupted. Please try again.',
      retryable: true,
    };
  }

  return {
    code: 'TRANSIENT_FAILURE',
    message: msg,
    retryable: true,
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula prefixes
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function exportTicketsToJson(tickets: readonly Ticket[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      count: tickets.length,
      tickets,
    },
    null,
    2
  );
}

export function exportTicketsToCsv(tickets: readonly Ticket[]): string {
  const headers = [
    'Ticket ID',
    'Customer Name',
    'Customer Email',
    'Category',
    'Order ID',
    'Refund Status',
    'Status',
    'Subject',
    'Created At',
    'Updated At',
    'First Response At',
    'Resolved At',
    'Message Count',
    'Version',
  ];

  const rows = tickets.map((t) =>
    [
      t.id,
      t.customerName,
      t.customerEmail,
      t.category,
      t.orderId,
      t.refundStatus ?? '',
      t.status,
      t.subject,
      t.createdAt,
      t.updatedAt,
      t.firstResponseAt ?? '',
      t.resolvedAt ?? '',
      t.messages.length,
      t.version,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}

const TICKET_SELECT = `
  id,
  submission_id,
  user_id,
  customer_name,
  customer_email,
  category,
  order_id,
  order_details,
  refund_status,
  subject,
  description,
  status,
  admin_owner_id,
  created_at,
  updated_at,
  first_response_at,
  resolved_at,
  version,
  ticket_messages (
    id,
    author_id,
    author_role,
    author_name,
    body,
    created_at
  ),
  ticket_activity (
    id,
    type,
    actor_name,
    actor_role,
    summary,
    from_status,
    to_status,
    created_at
  )
`;

export class SupabaseTicketRepository {
  private readonly client: SupabaseClient | null;

  constructor(client: SupabaseClient | null = defaultSupabaseClient) {
    this.client = client;
  }

  private requireClient(): RepoResult<SupabaseClient> {
    if (!this.client) {
      return {
        ok: false,
        error: {
          code: 'STORAGE_UNAVAILABLE',
          message:
            'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment.',
          retryable: false,
        },
      };
    }
    return { ok: true, data: this.client };
  }

  async executeWithRetry<T>(
    operation: () => Promise<RepoResult<T>>,
    onRetryProgress?: (attempt: number, maxRetries: number, delayMs: number) => void
  ): Promise<RepoResult<T>> {
    let lastResult = await operation();
    if (lastResult.ok || !lastResult.error.retryable) {
      return lastResult;
    }

    for (let attempt = 1; attempt <= MAX_AUTO_RETRIES; attempt += 1) {
      const delayMs = RETRY_DELAYS_MS[attempt - 1] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
      onRetryProgress?.(attempt, MAX_AUTO_RETRIES, delayMs);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      lastResult = await operation();
      if (lastResult.ok || !lastResult.error.retryable) {
        return lastResult;
      }
    }

    return lastResult;
  }

  async fetchTickets(): Promise<RepoResult<Ticket[]>> {
    const clientRes = this.requireClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('tickets')
        .select(TICKET_SELECT)
        .order('created_at', { ascending: false });

      if (error) {
        return { ok: false, error: mapSupabaseError(error) };
      }

      const tickets = ((data ?? []) as unknown as RawTicketRow[]).map(mapTicketFromRow);
      return { ok: true, data: tickets };
    } catch (err) {
      return {
        ok: false,
        error: mapSupabaseError({
          message: err instanceof Error ? err.message : 'Network error loading tickets.',
        }),
      };
    }
  }

  async fetchTicketById(ticketId: string): Promise<RepoResult<Ticket>> {
    const clientRes = this.requireClient();
    if (!clientRes.ok) return clientRes;

    const normalized = ticketId.trim().toUpperCase();
    if (!normalized) {
      return {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'Ticket ID is required.', retryable: false },
      };
    }

    try {
      const { data, error } = await clientRes.data
        .from('tickets')
        .select(TICKET_SELECT)
        .eq('id', normalized)
        .maybeSingle();

      if (error) {
        return { ok: false, error: mapSupabaseError(error) };
      }

      if (!data) {
        return {
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: `Ticket "${normalized}" was not found or you do not have access to view it.`,
            retryable: false,
          },
        };
      }

      return { ok: true, data: mapTicketFromRow(data as unknown as RawTicketRow) };
    } catch (err) {
      return {
        ok: false,
        error: mapSupabaseError({
          message: err instanceof Error ? err.message : 'Network error loading ticket.',
        }),
      };
    }
  }

  async lookupOrder(rawOrderId: string, signal?: AbortSignal): Promise<RepoResult<Order | null>> {
    const clientRes = this.requireClient();
    if (!clientRes.ok) return clientRes;

    const normalized = rawOrderId.trim().toUpperCase();
    if (!normalized || normalized === 'NOT APPLICABLE' || normalized === 'N/A') {
      return { ok: true, data: null };
    }

    try {
      let query = clientRes.data
        .from('orders')
        .select('*, refunds (*)')
        .eq('order_id', normalized);

      if (signal && typeof query.abortSignal === 'function') {
        query = query.abortSignal(signal);
      }

      const { data, error } = await query.maybeSingle();

      if (error) {
        if (signal?.aborted || /abort/i.test(error.message ?? '')) {
          throw new DOMException('Request aborted', 'AbortError');
        }
        return { ok: false, error: mapSupabaseError(error) };
      }

      if (!data) {
        return { ok: true, data: null };
      }

      return { ok: true, data: mapOrderFromRow(data as unknown as RawOrderRow) };
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err instanceof DOMException
          ? err
          : new DOMException('Request aborted', 'AbortError');
      }
      return {
        ok: false,
        error: mapSupabaseError({
          message: err instanceof Error ? err.message : 'Unable to look up order.',
        }),
      };
    }
  }

  async createTicket(
    input: Omit<CreateTicketInput, 'customerId'>
  ): Promise<RepoResult<{ ticket: Ticket; duplicate: boolean }>> {
    const clientRes = this.requireClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('create_ticket', {
        p_submission_id: input.submissionId,
        p_customer_name: input.customerName.trim(),
        p_customer_email: input.customerEmail.trim().toLowerCase(),
        p_category: input.category,
        p_order_id: input.orderId.trim(),
        p_subject: input.subject.trim(),
        p_description: input.description.trim(),
        p_allow_near_duplicate: Boolean(input.allowNearDuplicate),
      });

      if (error) {
        return { ok: false, error: mapSupabaseError(error) };
      }

      const envelope = data as RpcTicketEnvelope | null;
      if (!envelope || !envelope.ok || !envelope.ticket) {
        return {
          ok: false,
          error: {
            code: normalizeRpcErrorCode(envelope?.error_code),
            message: envelope?.message ?? 'Ticket could not be saved.',
            retryable: false,
            fieldErrors: envelope?.field_errors,
            conflictTicket: envelope?.conflict_ticket
              ? mapTicketFromJson(envelope.conflict_ticket)
              : undefined,
          },
        };
      }

      return {
        ok: true,
        data: {
          ticket: mapTicketFromJson(envelope.ticket),
          duplicate: Boolean(envelope.duplicate),
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: mapSupabaseError({
          message: err instanceof Error ? err.message : 'Network error submitting ticket.',
        }),
      };
    }
  }

  async addCustomerReply(
    ticketId: string,
    body: string,
    expectedVersion: number
  ): Promise<RepoResult<Ticket>> {
    return this.callTicketRpc('add_customer_reply', {
      p_ticket_id: ticketId,
      p_body: body.trim(),
      p_expected_version: expectedVersion,
    });
  }

  async adminClaimTicket(ticketId: string, expectedVersion: number): Promise<RepoResult<Ticket>> {
    return this.callTicketRpc('admin_claim_ticket', {
      p_ticket_id: ticketId,
      p_expected_version: expectedVersion,
    });
  }

  async adminReplyTicket(
    ticketId: string,
    body: string,
    expectedVersion: number
  ): Promise<RepoResult<Ticket>> {
    return this.callTicketRpc('admin_reply_ticket', {
      p_ticket_id: ticketId,
      p_body: body.trim(),
      p_expected_version: expectedVersion,
    });
  }

  async adminResolveTicket(
    ticketId: string,
    body: string,
    expectedVersion: number
  ): Promise<RepoResult<Ticket>> {
    return this.callTicketRpc('admin_resolve_ticket', {
      p_ticket_id: ticketId,
      p_body: body.trim(),
      p_expected_version: expectedVersion,
    });
  }

  private async callTicketRpc(
    fnName:
      | 'add_customer_reply'
      | 'admin_claim_ticket'
      | 'admin_reply_ticket'
      | 'admin_resolve_ticket',
    args: Record<string, unknown>
  ): Promise<RepoResult<Ticket>> {
    const clientRes = this.requireClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc(fnName, args);
      if (error) {
        return { ok: false, error: mapSupabaseError(error) };
      }

      const envelope = data as RpcTicketEnvelope | null;
      if (!envelope || !envelope.ok || !envelope.ticket) {
        return {
          ok: false,
          error: {
            code: normalizeRpcErrorCode(envelope?.error_code),
            message: envelope?.message ?? 'Action could not be completed.',
            retryable: false,
            conflictTicket: envelope?.conflict_ticket
              ? mapTicketFromJson(envelope.conflict_ticket)
              : undefined,
          },
        };
      }

      return { ok: true, data: mapTicketFromJson(envelope.ticket) };
    } catch (err) {
      return {
        ok: false,
        error: mapSupabaseError({
          message: err instanceof Error ? err.message : 'Network error completing request.',
        }),
      };
    }
  }
}

export const defaultSupabaseTicketRepository = new SupabaseTicketRepository();
