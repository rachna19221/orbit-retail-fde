import {
  ALL_TICKET_CATEGORIES,
  ALL_TICKET_STATUSES,
  FIELD_LIMITS,
  NOT_APPLICABLE_ORDER_ID,
  ORDER_REQUIRED_CATEGORIES,
} from '../config/constants';
import { findMockOrder } from '../data/mockOrders';
import type {
  CreateTicketInput,
  Order,
  Ticket,
  TicketCategory,
} from '../types/models';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface ValidationResult {
  valid: boolean;
  fieldErrors: Record<string, string>;
  normalizedOrderId: string;
  matchedOrder: Order | null;
}

export function isOrderRequiredCategory(category: TicketCategory | ''): boolean {
  if (!category) return false;
  return ORDER_REQUIRED_CATEGORIES.has(category);
}

export function validateCreateTicketInput(input: CreateTicketInput): ValidationResult {
  const fieldErrors: Record<string, string> = {};

  const name = input.customerName.trim();
  if (!name) {
    fieldErrors.customerName = 'Full name is required.';
  } else if (name.length < FIELD_LIMITS.customerNameMin || name.length > FIELD_LIMITS.customerNameMax) {
    fieldErrors.customerName = `Enter a name between ${FIELD_LIMITS.customerNameMin} and ${FIELD_LIMITS.customerNameMax} characters.`;
  }

  const email = input.customerEmail.trim().toLowerCase();
  if (!email) {
    fieldErrors.customerEmail = 'Email address is required.';
  } else if (email.length > FIELD_LIMITS.customerEmailMax || !EMAIL_PATTERN.test(email)) {
    fieldErrors.customerEmail = 'Enter a valid email address.';
  }

  const hasValidCategory = ALL_TICKET_CATEGORIES.includes(input.category);
  if (!hasValidCategory) {
    fieldErrors.category = 'Please select a valid ticket category.';
  }

  let normalizedOrderId = NOT_APPLICABLE_ORDER_ID;
  let matchedOrder: Order | null = null;
  const rawOrderId = input.orderId.trim();

  if (hasValidCategory && isOrderRequiredCategory(input.category)) {
    if (!rawOrderId || rawOrderId.toLowerCase() === NOT_APPLICABLE_ORDER_ID.toLowerCase()) {
      fieldErrors.orderId = `Order ID is required for ${input.category} tickets.`;
      normalizedOrderId = '';
    } else {
      const upperOrderId = rawOrderId.toUpperCase();
      matchedOrder = findMockOrder(upperOrderId);
      if (!matchedOrder) {
        fieldErrors.orderId = `Order ID "${upperOrderId}" was not found in our order records.`;
        normalizedOrderId = upperOrderId;
      } else {
        normalizedOrderId = matchedOrder.orderId;
      }
    }
  } else if (hasValidCategory) {
    if (
      !rawOrderId ||
      rawOrderId.toLowerCase() === NOT_APPLICABLE_ORDER_ID.toLowerCase() ||
      rawOrderId.toUpperCase() === 'N/A'
    ) {
      normalizedOrderId = NOT_APPLICABLE_ORDER_ID;
    } else {
      const upperOrderId = rawOrderId.toUpperCase();
      matchedOrder = findMockOrder(upperOrderId);
      if (!matchedOrder) {
        fieldErrors.orderId = `Order ID "${upperOrderId}" was not found. Leave blank for Not Applicable.`;
        normalizedOrderId = upperOrderId;
      } else {
        normalizedOrderId = matchedOrder.orderId;
      }
    }
  }

  const subject = input.subject.trim();
  if (!subject) {
    fieldErrors.subject = 'Subject is required.';
  } else if (subject.length < FIELD_LIMITS.subjectMin || subject.length > FIELD_LIMITS.subjectMax) {
    fieldErrors.subject = `Subject must be between ${FIELD_LIMITS.subjectMin} and ${FIELD_LIMITS.subjectMax} characters.`;
  }

  const description = input.description.trim();
  if (!description) {
    fieldErrors.description = 'Issue description is required.';
  } else if (
    description.length < FIELD_LIMITS.descriptionMin ||
    description.length > FIELD_LIMITS.descriptionMax
  ) {
    fieldErrors.description = `Describe your issue in ${FIELD_LIMITS.descriptionMin} to ${FIELD_LIMITS.descriptionMax} characters.`;
  }

  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
    normalizedOrderId,
    matchedOrder,
  };
}

export function validateReplyBody(rawBody: string): { valid: boolean; error?: string; trimmed: string } {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    return { valid: false, error: 'Response cannot be empty or whitespace only.', trimmed };
  }
  if (trimmed.length > FIELD_LIMITS.replyMax) {
    return {
      valid: false,
      error: `Response must be ${FIELD_LIMITS.replyMax} characters or fewer.`,
      trimmed,
    };
  }
  return { valid: true, trimmed };
}

export function isValidStoredTicket(value: unknown): value is Ticket {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;

  if (typeof t.id !== 'string' || !t.id.trim()) return false;
  if (typeof t.submissionId !== 'string' || !t.submissionId.trim()) return false;
  if (typeof t.customerId !== 'string' || !t.customerId.trim()) return false;
  if (typeof t.customerName !== 'string' || !t.customerName.trim()) return false;
  if (typeof t.customerEmail !== 'string' || !t.customerEmail.trim()) return false;
  if (typeof t.category !== 'string' || !ALL_TICKET_CATEGORIES.includes(t.category as TicketCategory)) {
    return false;
  }
  if (typeof t.orderId !== 'string' || !t.orderId.trim()) return false;
  if (typeof t.subject !== 'string' || !t.subject.trim()) return false;
  if (typeof t.description !== 'string') return false;
  if (typeof t.status !== 'string' || !ALL_TICKET_STATUSES.includes(t.status as Ticket['status'])) {
    return false;
  }
  if (t.assignedAgentId !== null && typeof t.assignedAgentId !== 'string') return false;
  if (!Array.isArray(t.messages) || t.messages.length === 0) return false;
  if (!Array.isArray(t.activityHistory)) return false;
  if (typeof t.createdAt !== 'string' || Number.isNaN(Date.parse(t.createdAt))) return false;
  if (typeof t.updatedAt !== 'string' || Number.isNaN(Date.parse(t.updatedAt))) return false;
  if (t.firstResponseAt !== null && (typeof t.firstResponseAt !== 'string' || Number.isNaN(Date.parse(t.firstResponseAt)))) {
    return false;
  }
  if (t.resolvedAt !== null && (typeof t.resolvedAt !== 'string' || Number.isNaN(Date.parse(t.resolvedAt)))) {
    return false;
  }
  if (typeof t.version !== 'number' || !Number.isInteger(t.version) || t.version < 1) return false;

  return true;
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function formatTicketTextForCopy(input: {
  customerName: string;
  customerEmail: string;
  category: string;
  orderId: string;
  subject: string;
  description: string;
  submissionId?: string;
}): string {
  return [
    'Orbit Retail Support Ticket Draft',
    `Submission Reference: ${input.submissionId ?? 'N/A'}`,
    `Name: ${input.customerName}`,
    `Email: ${input.customerEmail}`,
    `Category: ${input.category}`,
    `Order ID: ${input.orderId || 'Not Applicable'}`,
    `Subject: ${input.subject}`,
    'Issue Description:',
    input.description,
  ].join('\n');
}
