/**
 * Server-side PII & sensitive-data sanitizer applied before every outbound Gemini call.
 *
 * Important limitation: deterministic regex/pattern redaction substantially reduces
 * accidental transmission of structured PII (emails, phone numbers, card numbers, bank
 * identifiers, order/invoice IDs), but cannot guarantee detection of all free-form
 * sensitive information (such as arbitrary personal names or contextual secrets).
 * Use GEMINI_EXTERNAL_PROCESSING_ENABLED=false to disable outbound AI processing for
 * real customer tickets.
 */

export interface SanitizationResult {
  sanitized: string;
  redactionCount: number;
  redactedTypes: string[];
}

function passesLuhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function sanitizeTextForGemini(rawInput: string): SanitizationResult {
  let text = rawInput.trim();
  let redactionCount = 0;
  const types = new Set<string>();

  const replaceAndTrack = (
    pattern: RegExp,
    replacement: string | ((match: string, ...args: string[]) => string),
    typeLabel: string
  ) => {
    text = text.replace(pattern, (...args: unknown[]) => {
      const match = String(args[0]);
      if (typeof replacement === 'function') {
        const next = replacement(match, ...(args.slice(1) as string[]));
        if (next !== match) {
          redactionCount += 1;
          types.add(typeLabel);
        }
        return next;
      }
      redactionCount += 1;
      types.add(typeLabel);
      return replacement;
    });
  };

  // 1. Neutralize XML tag delimiters used to isolate untrusted customer text
  text = text.replace(/<\/?\s*customer_(?:subject|description)\s*>/gi, '[TAG_REMOVED]');

  // 2. Email addresses
  replaceAndTrack(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    '[REDACTED_EMAIL]',
    'email'
  );

  // 3. Payment card numbers (13-19 digits with optional spaces/dashes)
  replaceAndTrack(
    /\b(?:\d[ -]*?){13,19}\b/g,
    (match) => {
      const digitsOnly = match.replace(/\D/g, '');
      if (digitsOnly.length < 13 || digitsOnly.length > 19) return match;
      // Mask any Luhn-valid card number or 16-digit card-like sequence conservatively
      if (passesLuhnCheck(digitsOnly) || digitsOnly.length === 16) {
        return '[REDACTED_CARD]';
      }
      return match;
    },
    'card'
  );

  // 4. IBAN & explicit bank account / routing / IFSC identifiers
  replaceAndTrack(
    /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi,
    '[REDACTED_BANK_ACCOUNT]',
    'bank_account'
  );
  replaceAndTrack(
    /\b((?:bank\s*)?(?:account|acct|a\/c|routing|ifsc|swift|sort\s*code)\s*(?:no\.?|number|num|id|#|:)?\s*)([A-Z0-9-]{5,24})\b/gi,
    (_match, prefix) => `${prefix}[REDACTED_BANK_ACCOUNT]`,
    'bank_account'
  );

  // 5. Explicit order, ticket, invoice, and transaction identifiers
  replaceAndTrack(/\bORB-\d{4}-\d{5,}\b/gi, '[REDACTED_TICKET_ID]', 'ticket_id');
  replaceAndTrack(/\b(?:ORD|ORDER)[-_#]?\d{4,}\b/gi, '[REDACTED_ORDER_ID]', 'order_id');
  replaceAndTrack(/\b(?:INV|INVOICE)[-_#]?\d{4,}\b/gi, '[REDACTED_INVOICE_ID]', 'invoice_id');
  replaceAndTrack(
    /\b(?:TXN|UTR|REF)[-_#]?[A-Z0-9]{6,}\b/gi,
    '[REDACTED_TXN_ID]',
    'transaction_id'
  );

  // 6. SSN / national ID formatted patterns & explicit CVV/PIN/OTP values
  replaceAndTrack(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_ID]', 'national_id');
  replaceAndTrack(
    /\b((?:cvv|cvc|pin|otp|passcode)\s*(?:is|code|:|#)?\s*)(\d{3,8})\b/gi,
    (_match, prefix) => `${prefix}[REDACTED_SECRET]`,
    'secret_code'
  );

  // 7. Phone numbers (international or domestic with 7-15 digits)
  replaceAndTrack(
    /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,5}[\s.-]\d{3,5}(?:[\s.-]\d{2,5})?\b/g,
    (match) => {
      const digitsOnly = match.replace(/\D/g, '');
      if (digitsOnly.length < 7 || digitsOnly.length > 15) return match;
      return '[REDACTED_PHONE]';
    },
    'phone'
  );
  replaceAndTrack(/\+\d{7,15}\b/g, '[REDACTED_PHONE]', 'phone');

  // 8. Standalone long numeric identifiers (9-18 digits, e.g., unformatted phone/account numbers)
  replaceAndTrack(/\b\d{9,18}\b/g, '[REDACTED_NUMBER]', 'long_number');

  // 9. Explicit postal/PIN/ZIP codes and labeled addresses
  replaceAndTrack(
    /\b((?:address|addr)\s*[:=-]\s*)([^\n]{6,120})/gi,
    (_match, prefix) => `${prefix}[REDACTED_ADDRESS]`,
    'address'
  );
  replaceAndTrack(
    /\b((?:zip|postal|pin\s*code)\s*(?:code)?\s*[:=-]?\s*)([A-Z0-9 -]{4,10})\b/gi,
    (_match, prefix) => `${prefix}[REDACTED_POSTAL]`,
    'postal'
  );

  return {
    sanitized: text,
    redactionCount,
    redactedTypes: [...types],
  };
}
