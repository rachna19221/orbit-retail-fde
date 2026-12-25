import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type ConnectivityCategory =
  | 'connected'
  | 'missing_config'
  | 'invalid_url'
  | 'network_error'
  | 'auth_error'
  | 'permission_error'
  | 'not_found'
  | 'server_error'
  | 'unknown_error';

export interface SupabaseConnectivityReport {
  projectUrlConfigured: boolean;
  projectHost: string | null;
  apiKeyConfigured: boolean;
  clientInitialized: boolean;
  connectivity: 'Connected' | 'Failed';
  category: ConnectivityCategory;
  httpStatus: number | null;
  httpStatusText: string;
  checkedAt: string;
  latencyMs: number | null;
  errorDetails: string | null;
}

function readEnvValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Reject obvious placeholder values
  if (/^MY_SUPABASE_/i.test(trimmed) || trimmed.includes('<your-')) return '';
  return trimmed;
}

function parseValidHttpUrl(rawUrl: string): URL | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const rawSupabaseUrl = readEnvValue(import.meta.env.VITE_SUPABASE_URL);
const rawSupabaseAnonKey = readEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY);
const parsedSupabaseUrl = parseValidHttpUrl(rawSupabaseUrl);

export const supabaseEnvStatus = {
  projectUrlConfigured: Boolean(rawSupabaseUrl),
  projectUrlValid: Boolean(parsedSupabaseUrl),
  projectHost: parsedSupabaseUrl ? parsedSupabaseUrl.host : null,
  apiKeyConfigured: Boolean(rawSupabaseAnonKey),
} as const;

/**
 * Initialized only when both VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are present and valid.
 * Note: Never exposes or logs the API key, and never uses service_role on the client.
 */
export const supabase: SupabaseClient | null =
  parsedSupabaseUrl && rawSupabaseAnonKey
    ? createClient(parsedSupabaseUrl.origin, rawSupabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

/**
 * Performs a non-destructive API connectivity check against `/auth/v1/settings`
 * which does not require any application tables to exist and strictly verifies
 * both host reachability and anon key validity (returns 200 OK for a valid key,
 * 401 Unauthorized for an invalid/dummy key).
 * Note: Newer Supabase projects restrict the root PostgREST OpenAPI schema
 * endpoint (`GET /rest/v1/`) from anon access.
 */
export async function checkSupabaseConnectivity(): Promise<SupabaseConnectivityReport> {
  const checkedAt = new Date().toISOString();
  const base: Omit<
    SupabaseConnectivityReport,
    'connectivity' | 'category' | 'httpStatus' | 'httpStatusText' | 'latencyMs' | 'errorDetails'
  > = {
    projectUrlConfigured: supabaseEnvStatus.projectUrlConfigured,
    projectHost: supabaseEnvStatus.projectHost,
    apiKeyConfigured: supabaseEnvStatus.apiKeyConfigured,
    clientInitialized: supabase !== null,
    checkedAt,
  };

  if (!supabaseEnvStatus.projectUrlConfigured || !supabaseEnvStatus.apiKeyConfigured) {
    const missing: string[] = [];
    if (!supabaseEnvStatus.projectUrlConfigured) missing.push('VITE_SUPABASE_URL');
    if (!supabaseEnvStatus.apiKeyConfigured) missing.push('VITE_SUPABASE_ANON_KEY');
    return {
      ...base,
      connectivity: 'Failed',
      category: 'missing_config',
      httpStatus: null,
      httpStatusText: 'Not attempted',
      latencyMs: null,
      errorDetails: `Missing browser environment variable(s) via import.meta.env: ${missing.join(', ')}.`,
    };
  }

  if (!parsedSupabaseUrl) {
    return {
      ...base,
      connectivity: 'Failed',
      category: 'invalid_url',
      httpStatus: null,
      httpStatusText: 'Not attempted',
      latencyMs: null,
      errorDetails:
        'VITE_SUPABASE_URL is not a valid http/https URL (expected https://<project-ref>.supabase.co).',
    };
  }

  const endpoint = `${parsedSupabaseUrl.origin}/auth/v1/settings`;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8000);
  const startedAt = performance.now();

  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        apikey: rawSupabaseAnonKey,
        Authorization: `Bearer ${rawSupabaseAnonKey}`,
      },
      signal: controller.signal,
    });

    const latencyMs = Math.round(performance.now() - startedAt);
    const statusText = response.statusText || '';

    if (response.ok) {
      return {
        ...base,
        connectivity: 'Connected',
        category: 'connected',
        httpStatus: response.status,
        httpStatusText: statusText || 'OK',
        latencyMs,
        errorDetails: null,
      };
    }

    if (response.status === 401) {
      return {
        ...base,
        connectivity: 'Failed',
        category: 'auth_error',
        httpStatus: response.status,
        httpStatusText: statusText || 'Unauthorized',
        latencyMs,
        errorDetails:
          'Authentication failed (HTTP 401): Supabase rejected the anon/public API key. Verify you copied the anon public key for this exact project.',
      };
    }

    if (response.status === 403) {
      return {
        ...base,
        connectivity: 'Failed',
        category: 'permission_error',
        httpStatus: response.status,
        httpStatusText: statusText || 'Forbidden',
        latencyMs,
        errorDetails:
          'Permission failed (HTTP 403): The request reached Supabase, but the anon key was denied access to the REST schema endpoint.',
      };
    }

    if (response.status === 404) {
      return {
        ...base,
        connectivity: 'Failed',
        category: 'not_found',
        httpStatus: response.status,
        httpStatusText: statusText || 'Not Found',
        latencyMs,
        errorDetails:
          'Endpoint not found (HTTP 404): Verify VITE_SUPABASE_URL is the base project URL (https://<project-ref>.supabase.co) without extra path segments.',
      };
    }

    if (response.status >= 500) {
      return {
        ...base,
        connectivity: 'Failed',
        category: 'server_error',
        httpStatus: response.status,
        httpStatusText: statusText || 'Server Error',
        latencyMs,
        errorDetails: `Supabase returned a server error (HTTP ${response.status}). Retry shortly or check project status in Supabase Dashboard.`,
      };
    }

    return {
      ...base,
      connectivity: 'Failed',
      category: 'unknown_error',
      httpStatus: response.status,
      httpStatusText: statusText || 'Unexpected Status',
      latencyMs,
      errorDetails: `Unexpected HTTP ${response.status} response from Supabase REST endpoint.`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ...base,
      connectivity: 'Failed',
      category: 'network_error',
      httpStatus: null,
      httpStatusText: isAbort ? 'Timeout (8s)' : 'Network / CORS Error',
      latencyMs,
      errorDetails: isAbort
        ? 'Connectivity failure: Request to Supabase timed out after 8 seconds.'
        : 'Connectivity failure: Unable to reach the Supabase host (check project URL, network access, paused project status, or CORS/browser extensions).',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}
