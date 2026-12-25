import type { TicketCategory } from '../types/models';

export interface CategorySuggestionResult {
  category: TicketCategory | null;
  reason: string | null;
  ambiguous: boolean;
  source: 'keyword-fallback' | 'server-ai';
}

export interface CategorySuggester {
  suggest(input: {
    subject: string;
    description: string;
    forceRefresh?: boolean;
  }): Promise<CategorySuggestionResult>;
}

interface KeywordRule {
  pattern: RegExp;
  weight: number;
  label: string;
}

const MIN_MEANINGFUL_TEXT_LENGTH = 5;
const MIN_WINNING_SCORE = 2;
const MIN_SCORE_MARGIN = 1;
const SUBJECT_WEIGHT_MULTIPLIER = 1.5;

/**
 * Deterministic keyword & contextual-phrase rules for the 9 Orbit Retail categories.
 * Multi-word contextual phrases carry higher weight than generic single nouns so
 * phrases like "refund delayed" or "cancel my order" resolve cleanly over "order"/"delayed".
 */
const CATEGORY_RULES: Readonly<Record<TicketCategory, readonly KeywordRule[]>> = {
  'Payment Issues': [
    { pattern: /\b(double\s*charged?|charged\s*twice|billed\s*twice|duplicate\s*charge|duplicate\s*payment)\b/i, weight: 4, label: 'duplicate charge' },
    { pattern: /\b(payment\s*deducted|money\s*deducted|amount\s*deducted|debited\s*without)\b/i, weight: 4, label: 'payment deducted' },
    { pattern: /\b(payment\s*failed?|transaction\s*failed?|card\s*declined?|upi\s*failed?)\b/i, weight: 3.5, label: 'payment failure' },
    { pattern: /\b(billing\s*error|wrong\s*amount|overcharged?|invoice|receipt|charged)\b/i, weight: 2, label: 'billing issue' },
    { pattern: /\b(payment|debited|declined|upi|credit\s*card|debit\s*card|net\s*banking|wallet)\b/i, weight: 1.5, label: 'payment terms' },
  ],
  'Refund Status': [
    { pattern: /\b(refund\s*pending|refund\s*delayed|refund\s*status|where\s*is\s*(my\s*)?refund|refund\s*not\s*received|haven'?t\s*received\s*(my\s*)?refund|still\s*waiting\s*for\s*(my\s*)?refund)\b/i, weight: 4.5, label: 'refund status' },
    { pattern: /\b(refund\s*processing|refund\s*rejected|refund\s*timeline|when\s*will\s*(i\s*get\s*)?(my\s*)?refund)\b/i, weight: 4, label: 'refund progress' },
    { pattern: /\b(refund|refunded|reimbursement)\b/i, weight: 2.5, label: 'refund mention' },
  ],
  'Login Issues': [
    { pattern: /\b(unable\s*to\s*log\s*in|can'?t\s*log\s*in|cannot\s*log\s*in|login\s*failed?|login\s*issue|sign\s*in\s*issue|locked\s*out)\b/i, weight: 4.5, label: 'sign-in trouble' },
    { pattern: /\b(password\s*reset|reset\s*(my\s*)?password|forgot\s*password|otp\s*(not|never|expired|failing)|verification\s*code)\b/i, weight: 4, label: 'password or OTP reset' },
    { pattern: /\b(log\s*in|login|sign\s*in|signin|password|account\s*access|otp|2fa|two[\s-]*factor)\b/i, weight: 2, label: 'account access' },
  ],
  'Delivery Issues': [
    { pattern: /\b(delivery\s*delayed?|delayed\s*delivery|parcel\s*missing|package\s*missing|missing\s*package|never\s*arrived|not\s*delivered|lost\s*in\s*transit)\b/i, weight: 4.5, label: 'delivery delay or missing parcel' },
    { pattern: /\b(late\s*delivery|out\s*for\s*delivery|tracking\s*(not\s*updating|stuck|issue|number)|courier|missed\s*drop[\s-]*off|wrong\s*address)\b/i, weight: 3.5, label: 'shipping or tracking' },
    { pattern: /\b(delivery|delivered|shipping|shipped|parcel|package|transit|shipment|courier)\b/i, weight: 1.5, label: 'delivery terms' },
  ],
  Cancellation: [
    { pattern: /\b(cancel\s*(my\s*)?(the\s*)?order|cancel\s*before\s*dispatch|request\s*cancellation|want\s*to\s*cancel|please\s*cancel|stop\s*(my\s*)?shipment)\b/i, weight: 4.5, label: 'order cancellation' },
    { pattern: /\b(cancellation|cancel|cancelled|canceled)\b/i, weight: 2.5, label: 'cancellation request' },
  ],
  'Return and Replacement': [
    { pattern: /\b(return\s*(the\s*|my\s*|an?\s*)?(item|product|order)|exchange\s*(the\s*|my\s*|an?\s*)?(item|product|order|size)|replace\s*(the\s*|my\s*|an?\s*)?(item|product|order)|size\s*exchange|return\s*pickup|start\s*a?\s*return)\b/i, weight: 4.5, label: 'return or exchange' },
    { pattern: /\b(return|replacement|replace|exchange|pickup|send\s*back)\b/i, weight: 2.2, label: 'return/replacement terms' },
  ],
  'Product Issues': [
    { pattern: /\b(damaged\s*product|damaged\s*item|defective\s*item|defective\s*product|broken\s*on\s*arrival|arrived\s*(broken|damaged|cracked)|not\s*working|stopped\s*working|poor\s*quality)\b/i, weight: 4.5, label: 'damaged or defective product' },
    { pattern: /\b(missing\s*parts?|manufacturing\s*defect|warranty\s*claim|faulty|cracked|scratched|malfunction)\b/i, weight: 3.5, label: 'product defect or warranty' },
    { pattern: /\b(damaged|defective|defect|broken|warranty|quality\s*issue)\b/i, weight: 2, label: 'product condition' },
  ],
  'Order Issues': [
    { pattern: /\b(missing\s*items?|wrong\s*item\s*(sent|received|in\s*order)|order\s*confirmation|change\s*(my\s*)?order|modify\s*(my\s*)?order|edit\s*(my\s*)?order|item\s*missing\s*from\s*order|wrong\s*quantity)\b/i, weight: 4, label: 'order contents or edits' },
    { pattern: /\b(order\s*number|order\s*detail|order\s*issue|incomplete\s*order)\b/i, weight: 2.5, label: 'order issue' },
  ],
  Others: [
    { pattern: /\b(general\s*feedback|store\s*hours?|store\s*location|partnership|bulk\s*inquiry|suggestion|compliment|newsletter|unsubscribe|press\s*inquiry)\b/i, weight: 3, label: 'general inquiry' },
  ],
};

const ALL_CATEGORIES_LIST = Object.keys(CATEGORY_RULES) as TicketCategory[];

/**
 * Lightweight, deterministic keyword & contextual phrase matcher.
 * Returns null (ambiguous: true) when multiple categories tie closely,
 * so the UI leaves the dropdown unselected for safe manual choice.
 */
export function suggestCategoryFromText(input: {
  subject: string;
  description: string;
}): CategorySuggestionResult {
  const subject = input.subject.trim();
  const description = input.description.trim();
  const combinedLength = subject.length + description.length;

  if (combinedLength < MIN_MEANINGFUL_TEXT_LENGTH) {
    return {
      category: null,
      reason: null,
      ambiguous: false,
      source: 'keyword-fallback',
    };
  }

  const scored: Array<{ category: TicketCategory; score: number; reason: string | null }> = [];

  for (const category of ALL_CATEGORIES_LIST) {
    let score = 0;
    let bestRuleWeight = 0;
    let bestReason: string | null = null;

    for (const rule of CATEGORY_RULES[category]) {
      let ruleScore = 0;
      if (subject && rule.pattern.test(subject)) {
        ruleScore += rule.weight * SUBJECT_WEIGHT_MULTIPLIER;
      }
      if (description && rule.pattern.test(description)) {
        ruleScore += rule.weight;
      }
      if (ruleScore > 0) {
        score += ruleScore;
        if (ruleScore > bestRuleWeight) {
          bestRuleWeight = ruleScore;
          bestReason = rule.label;
        }
      }
    }

    if (score > 0) {
      scored.push({ category, score, reason: bestReason });
    }
  }

  if (scored.length === 0) {
    return {
      category: null,
      reason: null,
      ambiguous: false,
      source: 'keyword-fallback',
    };
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const runnerUp = scored[1];

  if (top.score < MIN_WINNING_SCORE) {
    return {
      category: null,
      reason: null,
      ambiguous: false,
      source: 'keyword-fallback',
    };
  }

  if (runnerUp && top.score - runnerUp.score < MIN_SCORE_MARGIN) {
    return {
      category: null,
      reason: null,
      ambiguous: true,
      source: 'keyword-fallback',
    };
  }

  return {
    category: top.category,
    reason: top.reason,
    ambiguous: false,
    source: 'keyword-fallback',
  };
}

/**
 * Default replaceable category suggester (deterministic local fallback).
 * A future server-side Gemini suggester can implement the exact same
 * `CategorySuggester` interface without changing form components.
 */
export const keywordFallbackCategorySuggester: CategorySuggester = {
  async suggest(input) {
    return suggestCategoryFromText(input);
  },
};
