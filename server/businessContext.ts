import type {
  BusinessContextInput,
  OrderDeliveryStatus,
  OrderPaymentStatus,
  RefundLifecycleStatus,
} from '../src/domain/priorityEngine.ts';
import type { TicketCategory } from '../src/types/models.ts';
import type { createAuthedSupabaseClient } from './supabaseAuth.ts';

type AuthedClient = NonNullable<ReturnType<typeof createAuthedSupabaseClient>>;

export interface AuthoritativeTicketRow {
  id: string;
  user_id: string;
  category: string;
  subject: string;
  description: string;
  order_ref_id?: string | null;
  order_id?: string | null;
  refund_status?: string | null;
  created_at?: string | null;
}

const VALID_DELIVERY_STATUSES = new Set<OrderDeliveryStatus>([
  'Processing',
  'Shipped',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
  'Delayed',
]);

const VALID_PAYMENT_STATUSES = new Set<OrderPaymentStatus>([
  'Paid',
  'Pending',
  'Refunded',
  'Partially Refunded',
  'Failed',
]);

const VALID_REFUND_STATUSES = new Set<RefundLifecycleStatus>([
  'Not Initiated',
  'Processing',
  'Completed',
  'Rejected',
]);

function normalizeDeliveryStatus(raw: unknown): OrderDeliveryStatus | null {
  return typeof raw === 'string' && VALID_DELIVERY_STATUSES.has(raw as OrderDeliveryStatus)
    ? (raw as OrderDeliveryStatus)
    : null;
}

function normalizePaymentStatus(raw: unknown): OrderPaymentStatus | null {
  return typeof raw === 'string' && VALID_PAYMENT_STATUSES.has(raw as OrderPaymentStatus)
    ? (raw as OrderPaymentStatus)
    : null;
}

function normalizeRefundStatus(raw: unknown): RefundLifecycleStatus | null {
  return typeof raw === 'string' && VALID_REFUND_STATUSES.has(raw as RefundLifecycleStatus)
    ? (raw as RefundLifecycleStatus)
    : null;
}

/**
 * Loads minimal, authorised business context for deterministic priority evaluation
 * using the caller's own Supabase JWT under RLS (zero service_role key required).
 *
 * Uses verified schema column names from supabase/schema.sql:
 * - public.orders: order_id, delivery_status, payment_status
 * - public.refunds: order_id, status, expected_by
 * - public.tickets: id, user_id, order_id, status, created_at, refund_status
 *
 * Missing order/refund rows or lookup errors leave those fields null (unknown).
 * Never sends order identifiers, amounts, payment details, or PII to Gemini.
 */
export async function loadTicketBusinessContext(
  client: AuthedClient,
  ticket: AuthoritativeTicketRow,
  evaluatedAtIso?: string
): Promise<BusinessContextInput> {
  const rawOrderId =
    typeof ticket.order_ref_id === 'string' && ticket.order_ref_id.trim()
      ? ticket.order_ref_id.trim()
      : typeof ticket.order_id === 'string' &&
          ticket.order_id.trim() &&
          ticket.order_id.trim() !== 'Not Applicable'
        ? ticket.order_id.trim()
        : null;

  let orderDeliveryStatus: OrderDeliveryStatus | null = null;
  let paymentStatus: OrderPaymentStatus | null = null;
  let refundStatus: RefundLifecycleStatus | null = normalizeRefundStatus(ticket.refund_status);
  let refundExpectedBy: string | null = null;
  let relatedUnresolvedComplaints: number | null = null;

  if (rawOrderId) {
    try {
      const [orderRes, refundRes, relatedRes] = await Promise.all([
        client
          .from('orders')
          .select('order_id, delivery_status, payment_status')
          .eq('order_id', rawOrderId)
          .maybeSingle(),
        client
          .from('refunds')
          .select('order_id, status, expected_by')
          .eq('order_id', rawOrderId)
          .maybeSingle(),
        client
          .from('tickets')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', ticket.user_id)
          .eq('order_id', rawOrderId)
          .neq('id', ticket.id)
          .in('status', ['Open', 'In Progress']),
      ]);

      if (!orderRes.error && orderRes.data) {
        orderDeliveryStatus = normalizeDeliveryStatus(orderRes.data.delivery_status);
        paymentStatus = normalizePaymentStatus(orderRes.data.payment_status);
      }

      if (!refundRes.error && refundRes.data) {
        refundStatus = normalizeRefundStatus(refundRes.data.status) ?? refundStatus;
        refundExpectedBy =
          typeof refundRes.data.expected_by === 'string' ? refundRes.data.expected_by : null;
      }

      if (!relatedRes.error && typeof relatedRes.count === 'number') {
        relatedUnresolvedComplaints = relatedRes.count;
      }
    } catch {
      // Leave unavailable DB facts as null (unknown) rather than blocking classification.
    }
  }

  return {
    orderDeliveryStatus,
    paymentStatus,
    refundStatus,
    refundExpectedBy,
    ticketCreatedAt: typeof ticket.created_at === 'string' ? ticket.created_at : null,
    relatedUnresolvedComplaints,
    subject: ticket.subject,
    description: ticket.description,
    category: (ticket.category as TicketCategory) ?? null,
    evaluatedAt: evaluatedAtIso ?? new Date().toISOString(),
  };
}
