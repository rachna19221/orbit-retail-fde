import type { TicketCategory, TicketStatus } from '../types/models';

export const APP_SCHEMA_VERSION = '1.0.0';

export const STORAGE_KEYS = {
  META: 'orbit:meta:v1',
  INDEX: 'orbit:index:v1',
  TICKET_PREFIX: 'orbit:ticket:',
  CUSTOMER: 'orbit:customer:v1',
  DRAFT: 'orbit:draft:v1',
  REPLY_DRAFTS: 'orbit:reply_drafts:v1',
  QUARANTINE: 'orbit:quarantine:v1',
  LOCK: 'orbit:lock:v1',
  LOCK_NAME: 'orbit_retail_ticket_write_lock',
} as const;

export const SESSION_STORAGE_KEYS = {
  STATE: 'orbit:session:v1',
} as const;

export const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;
export const MAX_AUTO_RETRIES = 3;

export const DUPLICATE_WINDOW_MS = 10_000;
export const NOT_APPLICABLE_ORDER_ID = 'Not Applicable';

export const FIELD_LIMITS = {
  customerNameMin: 2,
  customerNameMax: 80,
  customerEmailMin: 5,
  customerEmailMax: 120,
  subjectMin: 5,
  subjectMax: 120,
  descriptionMin: 10,
  descriptionMax: 2000,
  replyMin: 1,
  replyMax: 2000,
} as const;

export const STORAGE_QUOTA_ESTIMATE_BYTES = 5 * 1024 * 1024; // ~5 MB standard browser estimate
export const QUOTA_WARNING_RATIO = 0.7;
export const QUOTA_CRITICAL_RATIO = 0.85;

export const ALL_TICKET_CATEGORIES: readonly TicketCategory[] = [
  'Order Issues',
  'Delivery Issues',
  'Login Issues',
  'Payment Issues',
  'Refund Status',
  'Cancellation',
  'Return and Replacement',
  'Product Issues',
  'Others',
] as const;

export const ALL_TICKET_STATUSES: readonly TicketStatus[] = [
  'Open',
  'In Progress',
  'Resolved',
] as const;

export const ORDER_REQUIRED_CATEGORIES: ReadonlySet<TicketCategory> = new Set<TicketCategory>([
  'Order Issues',
  'Delivery Issues',
  'Payment Issues',
  'Refund Status',
  'Cancellation',
  'Return and Replacement',
  'Product Issues',
]);

export const REFUND_RELEVANT_CATEGORIES: ReadonlySet<TicketCategory> = new Set<TicketCategory>([
  'Refund Status',
  'Cancellation',
  'Return and Replacement',
]);

export const CATEGORY_META: Record<
  TicketCategory,
  {
    shortDescription: string;
    orderRequired: boolean;
    refundRelevant: boolean;
  }
> = {
  'Order Issues': {
    shortDescription: 'Missing items, order edits, or confirmation issues.',
    orderRequired: true,
    refundRelevant: false,
  },
  'Delivery Issues': {
    shortDescription: 'Delayed shipments, tracking updates, or missed drop-offs.',
    orderRequired: true,
    refundRelevant: false,
  },
  'Login Issues': {
    shortDescription: 'Password resets, OTP trouble, or account access help.',
    orderRequired: false,
    refundRelevant: false,
  },
  'Payment Issues': {
    shortDescription: 'Failed charges, double billing, or invoice questions.',
    orderRequired: true,
    refundRelevant: false,
  },
  'Refund Status': {
    shortDescription: 'Check progress and timeline on an active refund.',
    orderRequired: true,
    refundRelevant: true,
  },
  Cancellation: {
    shortDescription: 'Request cancellation before dispatch or check cancellation.',
    orderRequired: true,
    refundRelevant: true,
  },
  'Return and Replacement': {
    shortDescription: 'Start a return, exchange size, or replace a damaged item.',
    orderRequired: true,
    refundRelevant: true,
  },
  'Product Issues': {
    shortDescription: 'Defects, missing parts, warranty, or quality concerns.',
    orderRequired: true,
    refundRelevant: false,
  },
  Others: {
    shortDescription: 'General feedback, store inquiries, or anything else.',
    orderRequired: false,
    refundRelevant: false,
  },
};

export const STATUS_PRIORITY_ORDER: Record<TicketStatus, number> = {
  Open: 0,
  'In Progress': 1,
  Resolved: 2,
};

export const MEDIAN_FRT_BASELINE_HOURS = 19;
export const SLA_FIRST_RESPONSE_TARGET_HOURS = 4;
export const SLA_RESOLUTION_TARGET_HOURS = 24;
export const SLA_AT_RISK_RATIO = 0.75; // Flag unresolved tickets at 75% of SLA window
export const AGENT_OVERLOAD_THRESHOLD = 3; // Active tickets per agent highlighted in demo view

