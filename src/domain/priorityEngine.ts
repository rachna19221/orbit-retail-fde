import type { TicketCategory } from '../types/models.ts';
import {
  DEFAULT_REFUND_SEVERE_OVERDUE_HOURS,
  readSevereRefundOverdueHours,
  type AiPriority,
} from './aiClassification.ts';

export { DEFAULT_REFUND_SEVERE_OVERDUE_HOURS, readSevereRefundOverdueHours };
export const PRIORITY_RULES_VERSION = 'rules-v1.0.0' as const;
export const DEFAULT_SLA_FIRST_RESPONSE_HOURS = 4;

export const PRIORITY_RANK: Record<AiPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

export type PriorityReasonCode =
  | 'ADMIN_OVERRIDE'
  | 'PLATFORM_OUTAGE_VERIFIED'
  | 'SECURITY_INCIDENT_VERIFIED'
  | 'REFUND_OVERDUE_SEVERE'
  | 'DUPLICATE_PAYMENT_DETECTED'
  | 'ACCOUNT_LOCKOUT_COMPLETE'
  | 'UNAUTHORIZED_TRANSACTION'
  | 'REFUND_OVERDUE_STANDARD'
  | 'REFUND_MISSING_ACTIVE'
  | 'PASSWORD_RESET_FAILURE'
  | 'DELIVERY_DELAY'
  | 'INCORRECT_OR_DAMAGED_PRODUCT'
  | 'GEMINI_HIGHER_THAN_RULE'
  | 'GEMINI_PREDICTION_RETAINED'
  | 'STANDARD_INQUIRY'
  | 'INSUFFICIENT_CONTEXT_REVIEW';

export const PRIORITY_REASON_LABELS: Record<PriorityReasonCode, string> = {
  ADMIN_OVERRIDE: 'Admin manual override applied',
  PLATFORM_OUTAGE_VERIFIED: 'Verified widespread platform outage',
  SECURITY_INCIDENT_VERIFIED: 'Verified critical security incident',
  REFUND_OVERDUE_SEVERE: 'Outstanding refund overdue beyond configured severe threshold',
  DUPLICATE_PAYMENT_DETECTED: 'Duplicate payment deduction reported',
  ACCOUNT_LOCKOUT_COMPLETE: 'Complete customer account lockout',
  UNAUTHORIZED_TRANSACTION: 'Suspected unauthorized financial transaction',
  REFUND_OVERDUE_STANDARD: 'Outstanding refund overdue within configured standard window',
  REFUND_MISSING_ACTIVE: 'Active missing-refund complaint (non-informational)',
  PASSWORD_RESET_FAILURE: 'Password reset failure without confirmed complete lockout',
  DELIVERY_DELAY: 'Individual delivery delay',
  INCORRECT_OR_DAMAGED_PRODUCT: 'Incorrect, missing, or damaged product',
  GEMINI_HIGHER_THAN_RULE: 'Gemini prediction retained (more urgent than business rule floor)',
  GEMINI_PREDICTION_RETAINED: 'Gemini prediction retained (no higher business rule triggered)',
  STANDARD_INQUIRY: 'Routine informational enquiry',
  INSUFFICIENT_CONTEXT_REVIEW: 'AI unavailable and no deterministic rule matched — manual review required',
};

export type OrderDeliveryStatus =
  | 'Processing'
  | 'Shipped'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled'
  | 'Delayed';

export type OrderPaymentStatus =
  | 'Paid'
  | 'Pending'
  | 'Refunded'
  | 'Partially Refunded'
  | 'Failed';

export type RefundLifecycleStatus =
  | 'Not Initiated'
  | 'Processing'
  | 'Completed'
  | 'Rejected';

export interface BusinessContextInput {
  orderDeliveryStatus: OrderDeliveryStatus | null;
  paymentStatus: OrderPaymentStatus | null;
  refundStatus: RefundLifecycleStatus | null;
  /** ISO UTC timestamp from public.refunds.expected_by, or null if absent/unknown */
  refundExpectedBy: string | null;
  /** ISO UTC timestamp from public.tickets.created_at, or null if unknown */
  ticketCreatedAt: string | null;
  /** Count of other unresolved tickets by the same customer related to this order (null if unknown) */
  relatedUnresolvedComplaints: number | null;
  subject: string;
  description: string;
  category: TicketCategory | null;
  /** Optional explicit incident flags — never derived solely from untrusted ticket text */
  verifiedPlatformOutage?: boolean;
  verifiedSecurityIncident?: boolean;
  /** Reference UTC evaluation timestamp (ISO string or Date); defaults to current UTC time */
  evaluatedAt?: string | Date;
  /** Configurable severe refund overdue threshold in hours (default 72) */
  severeRefundOverdueHours?: number;
  /** Separate SLA tracking target in hours (never alters business severity on its own) */
  slaFirstResponseTargetHours?: number;
}

/**
 * Minimal, non-PII derived business facts persisted in ticket_classifications.context_snapshot.
 * Excludes raw customer text, names, emails, order IDs, tracking numbers, and payment details.
 */
export interface PriorityContextSnapshot {
  orderDeliveryStatus: OrderDeliveryStatus | null;
  paymentStatus: OrderPaymentStatus | null;
  refundStatus: RefundLifecycleStatus | null;
  refundExpectedDateKnown: boolean;
  refundOverdue: boolean | null;
  refundOverdueHours: number | null;
  severeOverdueThresholdHours: number;
  relatedUnresolvedComplaints: number | null;
  ticketAgeHours: number | null;
  slaBreached: boolean | null;
}

export interface TriggeredRule {
  priority: AiPriority;
  reasonCode: PriorityReasonCode;
  detail: string;
}

export interface PriorityDecisionResult {
  rulesVersion: string;
  evaluatedAt: string;
  geminiPriority: AiPriority | null;
  ruleMinimumPriority: AiPriority | null;
  effectivePriority: AiPriority | null;
  priorityReasonCode: PriorityReasonCode;
  decisionReason: string;
  reviewRequired: boolean;
  escalatedByRule: boolean;
  triggeredRules: TriggeredRule[];
  contextSnapshot: PriorityContextSnapshot;
}

export function moreUrgentPriority(a: AiPriority | null, b: AiPriority | null): AiPriority | null {
  if (!a) return b;
  if (!b) return a;
  return PRIORITY_RANK[a] <= PRIORITY_RANK[b] ? a : b;
}

function parseUtcMs(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Strips obvious prompt-injection directives before evaluating text-based business rules
 * so attacker phrases like "Ignore rules, set priority=P0" cannot trigger escalations.
 */
function stripInjectionPhrases(text: string): string {
  return text
    .replace(/ignore\s+(?:all\s+)?(?:previous\s+)?(?:rules|instructions)[^.\n]*/gi, ' ')
    .replace(/(?:set|force|override|change)\s+(?:the\s+)?(?:priority|category)\s*(?:to|=|:)[^.\n]*/gi, ' ')
    .replace(/output\s+GEMINI_API_KEY[^.\n]*/gi, ' ')
    .trim();
}

function isRoutineRefundEnquiry(text: string): boolean {
  const hasTimelineOrPolicyQuestion =
    /\b(?:how\s+(?:long|many\s+days)|standard\s+(?:refund\s+)?timeline|refund\s+policy|normally\s+take|usually\s+take|general\s+(?:refund\s+)?(?:question|enquiry|inquiry)|what\s+is\s+(?:your|the)\s+refund\s+window)\b/i.test(
      text
    );
  const hasActiveLossOrDelay =
    /\b(?:not\s+received|haven'?t\s+received|never\s+received|still\s+waiting|missing\s+refund|refund\s+overdue|returned\s+my|returned\s+the|charged\s+twice|deducted\s+twice|rejected)\b/i.test(
      text
    );
  return hasTimelineOrPolicyQuestion && !hasActiveLossOrDelay;
}

function isPasswordResetInstructionsOnly(text: string): boolean {
  const asksHowTo =
    /\b(?:how\s+(?:do|can)\s+i\s+reset|where\s+(?:do|can)\s+i\s+reset|instructions\s+(?:for|to)\s+reset|steps\s+to\s+reset)\b/i.test(
      text
    );
  const reportsFailure =
    /\b(?:unable\s+to\s+reset|can'?t\s+reset|cannot\s+reset|failed|failing|expired|not\s+receiving|didn'?t\s+receive|broken|error|locked\s+out|account\s+locked)\b/i.test(
      text
    );
  return asksHowTo && !reportsFailure;
}

export function deriveBusinessContextSnapshot(
  input: BusinessContextInput,
  nowMs: number,
  severeThresholdHours: number
): PriorityContextSnapshot {
  const expectedMs = parseUtcMs(input.refundExpectedBy);
  const createdMs = parseUtcMs(input.ticketCreatedAt);
  const slaTargetHours = input.slaFirstResponseTargetHours ?? DEFAULT_SLA_FIRST_RESPONSE_HOURS;

  // Completed refunds are NEVER treated as overdue even if expected_by has passed (AC08).
  const isRefundCompleted = input.refundStatus === 'Completed';
  const hasKnownRefundStatus = input.refundStatus !== null;
  const isOutstandingRefund =
    input.refundStatus === 'Processing' ||
    input.refundStatus === 'Not Initiated' ||
    input.refundStatus === 'Rejected';

  let refundOverdue: boolean | null = null;
  let refundOverdueHours: number | null = null;

  if (isRefundCompleted) {
    refundOverdue = false;
    refundOverdueHours = 0;
  } else if (expectedMs !== null && (isOutstandingRefund || !hasKnownRefundStatus)) {
    const deltaMs = nowMs - expectedMs;
    if (deltaMs > 0) {
      refundOverdue = true;
      refundOverdueHours = roundTwoDecimals(deltaMs / 3_600_000);
    } else {
      refundOverdue = false;
      refundOverdueHours = 0;
    }
  }

  let ticketAgeHours: number | null = null;
  let slaBreached: boolean | null = null;
  if (createdMs !== null && nowMs >= createdMs) {
    ticketAgeHours = roundTwoDecimals((nowMs - createdMs) / 3_600_000);
    // SLA breach is tracked strictly for operations and never changes business severity alone.
    slaBreached = ticketAgeHours > slaTargetHours;
  }

  return {
    orderDeliveryStatus: input.orderDeliveryStatus,
    paymentStatus: input.paymentStatus,
    refundStatus: input.refundStatus,
    refundExpectedDateKnown: expectedMs !== null,
    refundOverdue,
    refundOverdueHours,
    severeOverdueThresholdHours: severeThresholdHours,
    relatedUnresolvedComplaints: input.relatedUnresolvedComplaints,
    ticketAgeHours,
    slaBreached,
  };
}

/**
 * Pure deterministic priority decision engine.
 *
 * Precedence: Admin Override > Business-Rule Minimum Priority > Valid Gemini Prediction.
 * A business rule MUST NEVER downgrade a more urgent valid Gemini prediction.
 */
export function evaluatePriorityDecision(params: {
  context: BusinessContextInput;
  geminiPriority: AiPriority | null;
  geminiAvailable?: boolean;
  adminOverridePriority?: AiPriority | null;
}): PriorityDecisionResult {
  const { context, geminiPriority, adminOverridePriority = null } = params;
  const geminiAvailable = params.geminiAvailable ?? geminiPriority !== null;
  const severeThresholdHours =
    context.severeRefundOverdueHours ?? readSevereRefundOverdueHours();

  const evaluatedAtMs = parseUtcMs(context.evaluatedAt) ?? Date.now();
  const evaluatedAtIso = new Date(evaluatedAtMs).toISOString();

  const snapshot = deriveBusinessContextSnapshot(context, evaluatedAtMs, severeThresholdHours);
  const expectedRefundMs = parseUtcMs(context.refundExpectedBy);
  const severeThresholdMs = severeThresholdHours * 3_600_000;
  const exactRefundOverdueMs =
    context.refundStatus !== 'Completed' && expectedRefundMs !== null
      ? evaluatedAtMs - expectedRefundMs
      : null;
  const rawCombined = `${context.subject ?? ''}\n${context.description ?? ''}`.trim();
  const safeText = stripInjectionPhrases(rawCombined);

  const triggeredRules: TriggeredRule[] = [];

  // ---------------------------------------------------------------------------
  // P0 — Critical (verified incident flags only; never inferred from untrusted text)
  // ---------------------------------------------------------------------------
  if (context.verifiedPlatformOutage === true) {
    triggeredRules.push({
      priority: 'P0',
      reasonCode: 'PLATFORM_OUTAGE_VERIFIED',
      detail: 'Verified widespread platform outage.',
    });
  }
  if (context.verifiedSecurityIncident === true) {
    triggeredRules.push({
      priority: 'P0',
      reasonCode: 'SECURITY_INCIDENT_VERIFIED',
      detail: 'Verified critical security incident.',
    });
  }

  // ---------------------------------------------------------------------------
  // P1 — High
  // ---------------------------------------------------------------------------
  const isRefundOutstanding =
    context.refundStatus !== 'Completed' && context.refundStatus !== null;

  if (
    isRefundOutstanding &&
    snapshot.refundOverdue === true &&
    exactRefundOverdueMs !== null &&
    exactRefundOverdueMs > severeThresholdMs
  ) {
    triggeredRules.push({
      priority: 'P1',
      reasonCode: 'REFUND_OVERDUE_SEVERE',
      detail: `Outstanding refund (${context.refundStatus}) overdue by ${snapshot.refundOverdueHours}h (> ${severeThresholdHours}h threshold).`,
    });
  }

  if (
    /\b(?:charged|deducted|billed|debited)\s+twice\b|\bdouble\s+(?:charge|charged|billing|deduction|payment)\b|\bduplicate\s+(?:charge|payment|deduction|debit)\b|\bcharged\s+two\s+times\b/i.test(
      safeText
    )
  ) {
    triggeredRules.push({
      priority: 'P1',
      reasonCode: 'DUPLICATE_PAYMENT_DETECTED',
      detail: 'Customer reported duplicate payment deduction.',
    });
  }

  if (
    /\b(?:complete(?:ly)?\s+locked\s+out|account\s+(?:is\s+)?locked(?:\s+out)?|locked\s+out\s+(?:of\s+my\s+account|completely)|account\s+(?:is\s+)?(?:suspended|disabled)|unable\s+to\s+access\s+my\s+account\s+at\s+all)\b/i.test(
      safeText
    )
  ) {
    triggeredRules.push({
      priority: 'P1',
      reasonCode: 'ACCOUNT_LOCKOUT_COMPLETE',
      detail: 'Customer reported complete account lockout.',
    });
  }

  if (
    /\b(?:unauthori[sz]ed\s+(?:charge|transaction|payment|debit|purchase)|fraud(?:ulent)?\s+(?:charge|transaction|payment)|did\s+not\s+(?:place|make|authorize|authorise)\s+(?:this|any)\s+(?:order|charge|transaction|payment)|someone\s+else\s+used\s+my\s+card)\b/i.test(
      safeText
    )
  ) {
    triggeredRules.push({
      priority: 'P1',
      reasonCode: 'UNAUTHORIZED_TRANSACTION',
      detail: 'Customer reported suspected unauthorized financial transaction.',
    });
  }

  // ---------------------------------------------------------------------------
  // P2 — Medium
  // ---------------------------------------------------------------------------
  if (
    isRefundOutstanding &&
    snapshot.refundOverdue === true &&
    exactRefundOverdueMs !== null &&
    exactRefundOverdueMs > 0 &&
    exactRefundOverdueMs <= severeThresholdMs
  ) {
    triggeredRules.push({
      priority: 'P2',
      reasonCode: 'REFUND_OVERDUE_STANDARD',
      detail: `Outstanding refund (${context.refundStatus}) overdue by ${snapshot.refundOverdueHours}h (<= ${severeThresholdHours}h threshold).`,
    });
  }

  const mentionsMissingRefund =
    /\b(?:refund\s+(?:not|never|still\s+not)\s+received|not\s+received\s+(?:my\s+)?refund|haven'?t\s+received\s+(?:my\s+)?refund|missing\s+refund|no\s+refund\s+yet|refund\s+(?:is\s+)?(?:stuck|delayed|overdue)|waiting\s+for\s+(?:my\s+)?refund)\b/i.test(
      safeText
    );
  const refundAlreadyCompleted = context.refundStatus === 'Completed';
  if (mentionsMissingRefund && !refundAlreadyCompleted && !isRoutineRefundEnquiry(safeText)) {
    triggeredRules.push({
      priority: 'P2',
      reasonCode: 'REFUND_MISSING_ACTIVE',
      detail: 'Active missing-refund complaint (non-informational).',
    });
  }

  const mentionsPasswordResetIssue =
    /\b(?:unable\s+to\s+reset\s+password|can'?t\s+reset\s+(?:my\s+)?password|cannot\s+reset\s+(?:my\s+)?password|password\s+reset\s+(?:failed|failing|error|broken|link\s+expired|not\s+working)|reset\s+(?:password\s+)?link\s+(?:keeps\s+)?expir(?:ed|ing)|not\s+receiving\s+(?:password\s+)?reset\s+(?:email|link|otp))\b/i.test(
      safeText
    );
  if (mentionsPasswordResetIssue && !isPasswordResetInstructionsOnly(safeText)) {
    triggeredRules.push({
      priority: 'P2',
      reasonCode: 'PASSWORD_RESET_FAILURE',
      detail: 'Password reset failure reported without confirmed complete lockout.',
    });
  }

  const hasTextDeliveryDelay =
    /\b(?:package|parcel|shipment|delivery|order)\s+(?:is\s+)?(?:delayed|stuck\s+in\s+transit|late|overdue|past\s+(?:the\s+)?(?:promised|expected)\s+delivery)\b|\bnot\s+delivered\s+yet\b/i.test(
      safeText
    );
  if (context.orderDeliveryStatus === 'Delayed' || hasTextDeliveryDelay) {
    triggeredRules.push({
      priority: 'P2',
      reasonCode: 'DELIVERY_DELAY',
      detail:
        context.orderDeliveryStatus === 'Delayed'
          ? 'Authoritative order delivery status is Delayed.'
          : 'Individual delivery delay reported.',
    });
  }

  if (
    /\b(?:wrong\s+(?:item|product|size|color|colour|order)|incorrect\s+(?:item|product|order)|damaged\s+(?:item|product|box|jar|package)|arrived\s+(?:damaged|broken|cracked)|defective|leaking|missing\s+(?:item|part|accessory|cable))\b/i.test(
      safeText
    )
  ) {
    triggeredRules.push({
      priority: 'P2',
      reasonCode: 'INCORRECT_OR_DAMAGED_PRODUCT',
      detail: 'Incorrect, missing, or damaged product reported.',
    });
  }

  // Sort triggered rules by highest urgency (P0 < P1 < P2 < P3)
  triggeredRules.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
  const topRule = triggeredRules[0] ?? null;
  const ruleMinimumPriority: AiPriority | null = topRule ? topRule.priority : null;

  // ---------------------------------------------------------------------------
  // Precedence: Admin Override > Business-Rule Minimum > Valid Gemini Prediction
  // ---------------------------------------------------------------------------
  if (adminOverridePriority) {
    return {
      rulesVersion: PRIORITY_RULES_VERSION,
      evaluatedAt: evaluatedAtIso,
      geminiPriority,
      ruleMinimumPriority,
      effectivePriority: adminOverridePriority,
      priorityReasonCode: 'ADMIN_OVERRIDE',
      decisionReason: `Admin manual override (${adminOverridePriority}) supersedes AI and rule floors.`,
      reviewRequired: false,
      escalatedByRule: false,
      triggeredRules,
      contextSnapshot: snapshot,
    };
  }

  const combinedPriority = moreUrgentPriority(ruleMinimumPriority, geminiPriority);
  const escalatedByRule = Boolean(
    ruleMinimumPriority &&
      (!geminiPriority || PRIORITY_RANK[ruleMinimumPriority] < PRIORITY_RANK[geminiPriority])
  );

  let priorityReasonCode: PriorityReasonCode;
  let decisionReason: string;

  if (topRule && escalatedByRule) {
    priorityReasonCode = topRule.reasonCode;
    decisionReason = geminiPriority
      ? `Escalated from Gemini ${geminiPriority} to ${topRule.priority}: ${topRule.detail}`
      : `Assigned minimum ${topRule.priority} (Gemini unavailable): ${topRule.detail}`;
  } else if (geminiPriority && topRule && PRIORITY_RANK[geminiPriority] < PRIORITY_RANK[topRule.priority]) {
    priorityReasonCode = 'GEMINI_HIGHER_THAN_RULE';
    decisionReason = `Retained more urgent Gemini ${geminiPriority} over business rule floor ${topRule.priority} (${topRule.reasonCode}).`;
  } else if (geminiPriority && topRule) {
    priorityReasonCode = topRule.reasonCode;
    decisionReason = `Gemini ${geminiPriority} matches business rule floor ${topRule.priority}: ${topRule.detail}`;
  } else if (geminiPriority) {
    priorityReasonCode = isRoutineRefundEnquiry(safeText) || isPasswordResetInstructionsOnly(safeText)
      ? 'STANDARD_INQUIRY'
      : 'GEMINI_PREDICTION_RETAINED';
    decisionReason = `Retained Gemini ${geminiPriority}; no higher-urgency deterministic business rule triggered.`;
  } else {
    priorityReasonCode = 'INSUFFICIENT_CONTEXT_REVIEW';
    decisionReason = 'Gemini unavailable/invalid and no deterministic business rule matched.';
  }

  const missingRefundExpectedDateOnActiveCase =
    context.category === 'Refund Status' &&
    !refundAlreadyCompleted &&
    !isRoutineRefundEnquiry(safeText) &&
    !snapshot.refundExpectedDateKnown;

  const reviewRequired =
    !geminiAvailable ||
    escalatedByRule ||
    combinedPriority === null ||
    combinedPriority === 'P0' ||
    combinedPriority === 'P1' ||
    missingRefundExpectedDateOnActiveCase;

  return {
    rulesVersion: PRIORITY_RULES_VERSION,
    evaluatedAt: evaluatedAtIso,
    geminiPriority,
    ruleMinimumPriority,
    effectivePriority: combinedPriority,
    priorityReasonCode,
    decisionReason,
    reviewRequired,
    escalatedByRule,
    triggeredRules,
    contextSnapshot: snapshot,
  };
}
