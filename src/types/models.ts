export type TicketCategory =
  | 'Order Issues'
  | 'Delivery Issues'
  | 'Login Issues'
  | 'Payment Issues'
  | 'Refund Status'
  | 'Cancellation'
  | 'Return and Replacement'
  | 'Product Issues'
  | 'Others';

export type TicketStatus = 'Open' | 'In Progress' | 'Resolved';

export type RefundStatus =
  | 'Not Initiated'
  | 'Processing'
  | 'Completed'
  | 'Rejected';

export type MessageAuthorRole = 'customer' | 'agent' | 'system';

export type TicketActivityType =
  | 'created'
  | 'claimed'
  | 'replied'
  | 'resolved'
  | 'reassigned'
  | 'refund_updated';

export interface Customer {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  isDemoReference: true;
}

export interface OrderItem {
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface Refund {
  id: string;
  orderId: string;
  status: RefundStatus;
  amount: number;
  method: string;
  initiatedAt: string | null;
  updatedAt: string;
  expectedBy: string | null;
  reason: string;
}

export interface Order {
  orderId: string;
  orderDate: string;
  deliveryStatus:
    | 'Processing'
    | 'Shipped'
    | 'Out for Delivery'
    | 'Delivered'
    | 'Cancelled'
    | 'Delayed';
  deliveryDate: string | null;
  paymentStatus: 'Paid' | 'Pending' | 'Refunded' | 'Partially Refunded' | 'Failed';
  paymentMethod: string;
  totalAmount: number;
  currency: string;
  items: OrderItem[];
  shippingCity: string;
  trackingNumber: string | null;
  refund: Refund | null;
}

export interface Agent {
  id: string;
  name: string;
  roleTitle: string;
  specialty: TicketCategory;
  initials: string;
}

export interface ConversationMessage {
  id: string;
  authorRole: MessageAuthorRole;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface TicketActivity {
  id: string;
  type: TicketActivityType;
  actorName: string;
  actorRole: MessageAuthorRole;
  summary: string;
  fromStatus: TicketStatus | null;
  toStatus: TicketStatus | null;
  timestamp: string;
}

export interface OrderDetailsSnapshot {
  orderId: string;
  orderDate: string;
  deliveryStatus: Order['deliveryStatus'];
  deliveryDate: string | null;
  paymentStatus: Order['paymentStatus'];
  totalAmount: number;
  currency: string;
  itemsSummary: string;
  itemCount: number;
  shippingCity: string;
  trackingNumber: string | null;
  refund: Refund | null;
}

export type UserRole = 'customer' | 'admin';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt?: string;
}

export interface Ticket {
  id: string;
  submissionId: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  category: TicketCategory;
  orderId: string; // Valid ORD-XXXXX or "Not Applicable"
  orderDetails: OrderDetailsSnapshot | null;
  refundStatus: RefundStatus | null;
  subject: string;
  description: string;
  status: TicketStatus;
  assignedAgentId: string | null;
  adminOwnerId?: string | null;
  messages: ConversationMessage[];
  activityHistory: TicketActivity[];
  createdAt: string;
  updatedAt: string;
  firstResponseAt: string | null;
  resolvedAt: string | null;
  version: number;
}

export interface TicketDraft {
  customerName: string;
  customerEmail: string;
  category: TicketCategory | '';
  orderId: string;
  subject: string;
  description: string;
  submissionId: string;
  savedAt: string;
}

export interface SessionState {
  selectedAgentId: string;
  tabId: string;
  faultSimulation: {
    mode: 'none' | 'transient_once' | 'transient_always' | 'quota_exceeded' | 'unavailable';
    remainingTransientFailures: number;
  };
}

export interface QuarantineRecord {
  key: string;
  reason: string;
  rawSnippet: string;
  detectedAt: string;
}

export interface StorageMeta {
  schemaVersion: string;
  seeded: boolean;
  lastSeq: number;
  lastSeededAt: string | null;
}

export type AppErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_ORDER_ID'
  | 'DUPLICATE_SUBMISSION'
  | 'QUOTA_EXCEEDED'
  | 'STORAGE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'UNAUTHENTICATED'
  | 'CORRUPTED_DATA'
  | 'VERSION_CONFLICT'
  | 'INVALID_TRANSITION'
  | 'ALREADY_RESOLVED'
  | 'NOT_FOUND'
  | 'TRANSIENT_FAILURE';

export interface AppError {
  code: AppErrorCode;
  message: string;
  retryable: boolean;
  fieldErrors?: Record<string, string>;
  conflictTicket?: Ticket;
}

export interface CreateTicketInput {
  submissionId: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  category: TicketCategory;
  orderId: string;
  subject: string;
  description: string;
  allowNearDuplicate?: boolean;
}
