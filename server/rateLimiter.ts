/**
 * Configurable in-memory per-user sliding-window rate limiter for AI endpoints.
 * Ensures forceRefresh / skipCache flags can never bypass quota protection.
 *
 * Note: For multi-replica production deployments, back this interface with a
 * shared store (e.g., Redis or PostgreSQL rate-limit counter).
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface UserRateLimiter {
  check(key: string): RateLimitResult;
  reset(): void;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 10;
const MAX_TRACKED_KEYS = 2_000;

export function readRateLimitConfig(): { windowMs: number; maxRequests: number } {
  const rawWindow = Number(process.env.AI_RATE_LIMIT_WINDOW_MS ?? DEFAULT_WINDOW_MS);
  const rawMax = Number(process.env.AI_RATE_LIMIT_MAX_PER_USER ?? DEFAULT_MAX_REQUESTS);

  const windowMs =
    Number.isFinite(rawWindow) && rawWindow >= 1_000 ? Math.round(rawWindow) : DEFAULT_WINDOW_MS;
  const maxRequests =
    Number.isFinite(rawMax) && rawMax >= 1 ? Math.round(rawMax) : DEFAULT_MAX_REQUESTS;

  return { windowMs, maxRequests };
}

export function createUserRateLimiter(options?: {
  windowMs?: number;
  maxRequests?: number;
  now?: () => number;
}): UserRateLimiter {
  const cfg = readRateLimitConfig();
  const windowMs = options?.windowMs ?? cfg.windowMs;
  const maxRequests = options?.maxRequests ?? cfg.maxRequests;
  const nowFn = options?.now ?? (() => Date.now());
  const buckets = new Map<string, number[]>();

  const prune = (now: number) => {
    const cutoff = now - windowMs;
    for (const [k, timestamps] of buckets) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, fresh);
      }
    }
  };

  return {
    check(key: string): RateLimitResult {
      const now = nowFn();
      const cutoff = now - windowMs;

      if (buckets.size >= MAX_TRACKED_KEYS && !buckets.has(key)) {
        prune(now);
        if (buckets.size >= MAX_TRACKED_KEYS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey) buckets.delete(oldestKey);
        }
      }

      const existing = (buckets.get(key) ?? []).filter((t) => t > cutoff);
      if (existing.length >= maxRequests) {
        const oldest = existing[0];
        const retryAfterMs = Math.max(1_000, oldest + windowMs - now);
        buckets.set(key, existing);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
        };
      }

      existing.push(now);
      buckets.set(key, existing);
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - existing.length),
        retryAfterSeconds: 0,
      };
    },
    reset() {
      buckets.clear();
    },
  };
}
