import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedCaller {
  userId: string;
  email: string;
  role: 'customer' | 'admin';
  accessToken: string;
}

export function getSupabaseServerConfig(): {
  url: string;
  anonKey: string;
} {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  return { url, anonKey };
}

export function createAuthedSupabaseClient(accessToken: string): SupabaseClient | null {
  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey || !accessToken) return null;

  return createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function extractBearerToken(authorizationHeader: string | undefined): string {
  if (!authorizationHeader) return '';
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  return match ? match[1].trim() : '';
}

/**
 * Verifies a Supabase JWT access token against Supabase Auth and resolves the
 * caller's authoritative role from public.profiles under RLS.
 */
export async function verifySupabaseCaller(
  authorizationHeader: string | undefined
): Promise<{ ok: true; caller: AuthenticatedCaller } | { ok: false; status: 401 | 503; error: string }> {
  const accessToken = extractBearerToken(authorizationHeader);
  if (!accessToken) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  const { url, anonKey } = getSupabaseServerConfig();
  if (!url || !anonKey) {
    return { ok: false, status: 503, error: 'Supabase server configuration is missing.' };
  }

  try {
    const client = createAuthedSupabaseClient(accessToken);
    if (!client) {
      return { ok: false, status: 503, error: 'Supabase client unavailable.' };
    }

    const { data: userData, error: userErr } = await client.auth.getUser(accessToken);
    if (userErr || !userData?.user) {
      return { ok: false, status: 401, error: 'Invalid or expired session token.' };
    }

    const userId = userData.user.id;
    const email = (userData.user.email ?? '').trim().toLowerCase();

    const { data: profileData, error: profileErr } = await client
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    if (profileErr) {
      return { ok: false, status: 503, error: 'Unable to verify user role.' };
    }

    const role: 'customer' | 'admin' = profileData?.role === 'admin' ? 'admin' : 'customer';
    return {
      ok: true,
      caller: {
        userId,
        email,
        role,
        accessToken,
      },
    };
  } catch {
    return { ok: false, status: 503, error: 'Authentication verification failed.' };
  }
}
