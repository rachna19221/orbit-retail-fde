import type { CustomerAiSuggestionResponse } from './aiClassification';
import {
  suggestCategoryFromText,
  type CategorySuggester,
  type CategorySuggestionResult,
} from './categorySuggester';
import type { TicketCategory } from '../types/models';

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  result: CategorySuggestionResult;
  expiresAt: number;
}

const suggestionCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<CategorySuggestionResult>>();

export function clearAiSuggestionCache(): void {
  suggestionCache.clear();
  inFlightRequests.clear();
}

export interface ServerAiSuggestOptions {
  subject: string;
  description: string;
  accessToken?: string | null;
  userId?: string | null;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}

/**
 * Calls the server-side Gemini classification endpoint (/api/ai/suggest-category)
 * using the authenticated Supabase bearer token. Never calls Gemini from the browser
 * and never exposes AI priority to customers.
 *
 * Falls back explicitly to keyword matching with source: 'keyword-fallback'
 * when the server endpoint is unreachable, unauthenticated, or reports fallback.
 */
export async function suggestCategoryWithServerAi(
  options: ServerAiSuggestOptions
): Promise<CategorySuggestionResult> {
  const subject = options.subject.trim();
  const description = options.description.trim();

  if (subject.length + description.length < 5) {
    return {
      category: null,
      reason: null,
      ambiguous: false,
      source: 'keyword-fallback',
    };
  }

  // Without a valid auth session token, fall back transparently without calling Gemini
  if (!options.accessToken) {
    return suggestCategoryFromText({ subject, description });
  }

  const cacheKey = `${options.userId ?? 'anon'}:${subject}\n---\n${description}`;

  if (!options.forceRefresh) {
    const cached = suggestionCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.result;
    }
    if (cached) {
      suggestionCache.delete(cacheKey);
    }

    const existing = inFlightRequests.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const requestPromise = (async (): Promise<CategorySuggestionResult> => {
    try {
      const response = await fetch('/api/ai/suggest-category', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.accessToken}`,
        },
        body: JSON.stringify({
          subject,
          description,
          forceRefresh: Boolean(options.forceRefresh),
        }),
        signal: options.signal,
      });

      if (!response.ok) {
        return suggestCategoryFromText({ subject, description });
      }

      const payload = (await response.json()) as Partial<CustomerAiSuggestionResponse>;
      const isGemini = payload.source === 'gemini' && Boolean(payload.category);

      const result: CategorySuggestionResult = {
        category: (payload.category ?? null) as TicketCategory | null,
        reason: isGemini ? 'Gemini classification' : null,
        ambiguous: Boolean(payload.ambiguous),
        // Preserve honest provenance: ONLY mark 'server-ai' when backend confirms Gemini
        source: isGemini ? 'server-ai' : 'keyword-fallback',
      };

      if (isGemini && !options.forceRefresh) {
        suggestionCache.set(cacheKey, {
          result,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
      }

      return result;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      return suggestCategoryFromText({ subject, description });
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  if (!options.forceRefresh) {
    inFlightRequests.set(cacheKey, requestPromise);
  }

  return requestPromise;
}

export function createServerAiCategorySuggester(params: {
  getAccessToken: () => string | null | undefined;
  getUserId: () => string | null | undefined;
}): CategorySuggester {
  return {
    suggest(input) {
      return suggestCategoryWithServerAi({
        subject: input.subject,
        description: input.description,
        accessToken: params.getAccessToken(),
        userId: params.getUserId(),
        forceRefresh: input.forceRefresh,
      });
    },
  };
}

/**
 * Non-blocking post-submission hook to persist the server's trusted AI classification
 * record for a newly created ticket. Failures are silently absorbed so ticket creation
 * is never blocked or delayed.
 */
export async function attachClassificationToTicket(params: {
  ticketId: string;
  originalCategory: TicketCategory;
  subject: string;
  description: string;
  accessToken?: string | null;
}): Promise<{ persisted: boolean; status: string }> {
  if (!params.accessToken) {
    return { persisted: false, status: 'unauthenticated' };
  }
  try {
    const response = await fetch('/api/ai/attach-classification', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify({
        ticketId: params.ticketId,
        originalCategory: params.originalCategory,
        subject: params.subject,
        description: params.description,
      }),
    });
    if (!response.ok) {
      return { persisted: false, status: 'error' };
    }
    const data = (await response.json()) as { persisted?: boolean; status?: string };
    return {
      persisted: Boolean(data.persisted),
      status: data.status ?? 'unknown',
    };
  } catch {
    return { persisted: false, status: 'network_error' };
  }
}
