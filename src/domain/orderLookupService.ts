import { NOT_APPLICABLE_ORDER_ID } from '../config/constants';
import {
  defaultSupabaseTicketRepository,
  type RepoResult,
} from '../storage/supabaseTicketRepository';
import type { Order } from '../types/models';

export const ORDER_ID_FORMAT_PATTERN = /^ORD-\d{5,}$/;
export const ORDER_LOOKUP_DEBOUNCE_MS = 500;
export const ORDER_CACHE_TTL_MS = 60_000;

export const ORDER_INVALID_MESSAGE =
  "We couldn't find this order in your account. Please check the Order ID.";
export const ORDER_NETWORK_ERROR_MESSAGE =
  'Unable to verify your order. Please retry.';
export const ORDER_FORMAT_ERROR_MESSAGE =
  'Enter a valid Order ID format (for example, ORD-10001).';

export type OrderLookupStatus =
  | 'idle'
  | 'incomplete'
  | 'loading'
  | 'valid'
  | 'invalid'
  | 'network_error';

export type OrderLookupOutcome =
  | { status: 'valid'; orderId: string; order: Order; fromCache: boolean }
  | { status: 'invalid'; orderId: string; message: string }
  | { status: 'network_error'; orderId: string; message: string }
  | { status: 'aborted'; orderId: string };

interface CacheEntry {
  order: Order;
  expiresAt: number;
}

export type OrderFetcher = (
  orderId: string,
  signal?: AbortSignal
) => Promise<RepoResult<Order | null>>;

/** Trims surrounding whitespace and normalizes Order IDs to uppercase. */
export function normalizeOrderId(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isNotApplicableOrderId(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return (
    normalized === '' ||
    normalized === NOT_APPLICABLE_ORDER_ID.toLowerCase() ||
    normalized === 'n/a'
  );
}

export function isValidOrderIdFormat(raw: string): boolean {
  return ORDER_ID_FORMAT_PATTERN.test(normalizeOrderId(raw));
}

/**
 * Short-lived, user-scoped in-memory cache for successful order lookups only.
 * Never persists sensitive order data in localStorage or sessionStorage.
 */
class UserScopedOrderCache {
  private readonly store = new Map<string, CacheEntry>();

  private buildKey(userId: string, normalizedOrderId: string): string {
    return `${userId}:${normalizedOrderId}`;
  }

  get(userId: string | null | undefined, rawOrderId: string, now = Date.now()): Order | null {
    if (!userId) return null;
    const key = this.buildKey(userId, normalizeOrderId(rawOrderId));
    const entry = this.store.get(key);
    if (!entry) return null;
    if (now >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.order;
  }

  set(
    userId: string | null | undefined,
    rawOrderId: string,
    order: Order,
    ttlMs = ORDER_CACHE_TTL_MS,
    now = Date.now()
  ): void {
    if (!userId) return;
    const key = this.buildKey(userId, normalizeOrderId(rawOrderId));
    this.store.set(key, {
      order,
      expiresAt: now + Math.min(ttlMs, ORDER_CACHE_TTL_MS),
    });
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}

export const orderLookupCache = new UserScopedOrderCache();

export function clearOrderLookupCache(): void {
  orderLookupCache.clear();
}

/**
 * Coordinates user-scoped caching, in-flight request deduplication,
 * and stale-response cancellation around the existing Supabase lookupOrder service.
 */
export class OrderLookupService {
  private readonly fetcher: OrderFetcher;
  private readonly cache: UserScopedOrderCache;
  private readonly ttlMs: number;
  private readonly inFlight = new Map<
    string,
    { promise: Promise<RepoResult<Order | null>>; controller: AbortController }
  >();
  private activeKey: string | null = null;
  private activeRequestSeq = 0;

  constructor(options?: {
    fetcher?: OrderFetcher;
    ttlMs?: number;
    cache?: UserScopedOrderCache;
  }) {
    this.fetcher =
      options?.fetcher ??
      ((orderId, signal) => defaultSupabaseTicketRepository.lookupOrder(orderId, signal));
    this.cache = options?.cache ?? orderLookupCache;
    this.ttlMs = Math.min(options?.ttlMs ?? ORDER_CACHE_TTL_MS, ORDER_CACHE_TTL_MS);
  }

  getCached(userId: string | null | undefined, rawOrderId: string, now = Date.now()): Order | null {
    return this.cache.get(userId, rawOrderId, now);
  }

  clearCache(): void {
    this.cache.clear();
  }

  /** Cancels any pending lookup so late responses are aborted and ignored. */
  cancelActive(): void {
    this.activeRequestSeq += 1;
    if (this.activeKey) {
      const entry = this.inFlight.get(this.activeKey);
      entry?.controller.abort();
      this.inFlight.delete(this.activeKey);
      this.activeKey = null;
    }
  }

  async lookup(
    userId: string | null | undefined,
    rawOrderId: string,
    options?: { skipCache?: boolean; now?: number }
  ): Promise<OrderLookupOutcome> {
    const normalized = normalizeOrderId(rawOrderId);

    if (!ORDER_ID_FORMAT_PATTERN.test(normalized)) {
      return {
        status: 'invalid',
        orderId: normalized,
        message: ORDER_FORMAT_ERROR_MESSAGE,
      };
    }

    const now = options?.now ?? Date.now();
    if (!options?.skipCache) {
      const cached = this.cache.get(userId, normalized, now);
      if (cached) {
        this.cancelActive();
        return { status: 'valid', orderId: normalized, order: cached, fromCache: true };
      }
    }

    const key = `${userId ?? 'anon'}:${normalized}`;
    const seq = ++this.activeRequestSeq;

    // Abort superseded lookup targeting a DIFFERENT order ID
    if (this.activeKey && this.activeKey !== key) {
      const prev = this.inFlight.get(this.activeKey);
      prev?.controller.abort();
      this.inFlight.delete(this.activeKey);
    }

    this.activeKey = key;

    // Deduplicate concurrent identical requests (e.g., debounce + blur racing)
    let entry = this.inFlight.get(key);
    if (!entry) {
      const controller = new AbortController();
      const promise = this.fetcher(normalized, controller.signal);
      entry = { promise, controller };
      this.inFlight.set(key, entry);
    }

    try {
      const res = await entry.promise;

      // Ignore stale responses if a newer request or cancellation occurred
      if (seq !== this.activeRequestSeq) {
        return { status: 'aborted', orderId: normalized };
      }

      if (this.inFlight.get(key) === entry) {
        this.inFlight.delete(key);
      }
      if (this.activeKey === key) {
        this.activeKey = null;
      }

      if (!res.ok) {
        if (res.error.code === 'PERMISSION_DENIED' || res.error.code === 'NOT_FOUND') {
          return {
            status: 'invalid',
            orderId: normalized,
            message: ORDER_INVALID_MESSAGE,
          };
        }
        return {
          status: 'network_error',
          orderId: normalized,
          message: ORDER_NETWORK_ERROR_MESSAGE,
        };
      }

      if (!res.data) {
        return {
          status: 'invalid',
          orderId: normalized,
          message: ORDER_INVALID_MESSAGE,
        };
      }

      // Cache successful found lookups only (max 60s, user-scoped, in-memory)
      this.cache.set(userId, normalized, res.data, this.ttlMs, now);
      return {
        status: 'valid',
        orderId: normalized,
        order: res.data,
        fromCache: false,
      };
    } catch (err) {
      if (this.inFlight.get(key) === entry) {
        this.inFlight.delete(key);
      }
      if (this.activeKey === key) {
        this.activeKey = null;
      }

      if (seq !== this.activeRequestSeq || (err instanceof DOMException && err.name === 'AbortError')) {
        return { status: 'aborted', orderId: normalized };
      }

      return {
        status: 'network_error',
        orderId: normalized,
        message: ORDER_NETWORK_ERROR_MESSAGE,
      };
    }
  }
}

export const defaultOrderLookupService = new OrderLookupService();
