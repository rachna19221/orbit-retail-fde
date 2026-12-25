import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabaseClient';
import { clearAiSuggestionCache } from '../domain/aiCategoryClient';
import { clearOrderLookupCache } from '../domain/orderLookupService';
import { clearTicketDraft } from '../storage/draftStorage';
import type { UserProfile, UserRole } from '../types/models';

export interface AuthActionResult {
  ok: boolean;
  needsEmailConfirmation?: boolean;
  error?: string;
  role?: UserRole;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  isAdmin: boolean;
  isAuthenticated: boolean;
  loading: boolean;
  supabaseConfigured: boolean;
  profileSetupError: string | null;
  signUp: (params: { fullName: string; email: string; password: string }) => Promise<AuthActionResult>;
  signIn: (params: { email: string; password: string }) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ADMIN_EMAIL = 'admin@gmail.com';

async function loadUserProfile(user: User): Promise<{
  profile: UserProfile;
  setupError: string | null;
}> {
  const email = (user.email ?? '').trim().toLowerCase();
  const fallbackName =
    typeof user.user_metadata?.full_name === 'string' && user.user_metadata.full_name.trim()
      ? user.user_metadata.full_name.trim()
      : email === ADMIN_EMAIL
        ? 'Orbit Retail Admin'
        : email.split('@')[0] || 'Customer';

  if (!supabase) {
    return {
      profile: { id: user.id, email, fullName: fallbackName, role: 'customer' },
      setupError: 'Supabase is not configured.',
    };
  }

  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, full_name, role, created_at')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    const missingTable = error.code === 'PGRST205' || error.code === '42P01';
    return {
      profile: {
        id: user.id,
        email,
        fullName: fallbackName,
        // Never grant admin privileges from client fallback — DB must confirm role
        role: 'customer',
      },
      setupError: missingTable
        ? 'Database tables are not installed yet. Run supabase/schema.sql and supabase/seed.sql in your Supabase SQL Editor.'
        : 'Could not verify your account profile from the database.',
    };
  }

  if (!data) {
    return {
      profile: {
        id: user.id,
        email,
        fullName: fallbackName,
        role: 'customer',
      },
      setupError:
        'Profile record is missing. Re-run supabase/schema.sql so the signup trigger backfills your profile.',
    };
  }

  return {
    profile: {
      id: data.id,
      email: data.email,
      fullName: data.full_name || fallbackName,
      role: data.role === 'admin' ? 'admin' : 'customer',
      createdAt: data.created_at,
    },
    setupError: null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileSetupError, setProfileSetupError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const hydrateFromSession = useCallback(async (nextSession: Session | null) => {
    setSession((prev) => {
      if ((prev?.user?.id ?? null) !== (nextSession?.user?.id ?? null)) {
        clearAiSuggestionCache();
        clearOrderLookupCache();
        clearTicketDraft();
      }
      return nextSession;
    });
    if (!nextSession?.user) {
      clearAiSuggestionCache();
      clearOrderLookupCache();
      clearTicketDraft();
      setProfile(null);
      setProfileSetupError(null);
      setLoading(false);
      return;
    }

    const result = await loadUserProfile(nextSession.user);
    setProfile(result.profile);
    setProfileSetupError(result.setupError);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      void hydrateFromSession(data.session ?? null);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      // Avoid calling async Supabase queries synchronously inside callback deadlock edge-case
      window.setTimeout(() => {
        if (active) void hydrateFromSession(nextSession);
      }, 0);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [hydrateFromSession]);

  const refreshProfile = useCallback(async () => {
    if (!session?.user) return;
    const result = await loadUserProfile(session.user);
    setProfile(result.profile);
    setProfileSetupError(result.setupError);
  }, [session?.user]);

  const signUp = useCallback(
    async ({
      fullName,
      email,
      password,
    }: {
      fullName: string;
      email: string;
      password: string;
    }): Promise<AuthActionResult> => {
      if (!supabase) {
        return { ok: false, error: 'Supabase is not configured.' };
      }

      const normalizedEmail = email.trim().toLowerCase();
      const trimmedName = fullName.trim();

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            full_name: trimmedName,
          },
        },
      });

      if (error) {
        return { ok: false, error: error.message };
      }

      // If Supabase returned a session immediately (email confirmation OFF)
      if (data.session?.user) {
        setSession(data.session);
        const loaded = await loadUserProfile(data.session.user);
        setProfile(loaded.profile);
        setProfileSetupError(loaded.setupError);
        return { ok: true, role: loaded.profile.role };
      }

      // Graceful handling when Supabase Auth still has "Confirm email" enabled
      return { ok: true, needsEmailConfirmation: true };
    },
    []
  );

  const signIn = useCallback(
    async ({ email, password }: { email: string; password: string }): Promise<AuthActionResult> => {
      if (!supabase) {
        return { ok: false, error: 'Supabase is not configured.' };
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (error) {
        return { ok: false, error: error.message };
      }

      if (data.session?.user) {
        setSession(data.session);
        const loaded = await loadUserProfile(data.session.user);
        setProfile(loaded.profile);
        setProfileSetupError(loaded.setupError);
        return { ok: true, role: loaded.profile.role };
      }

      return { ok: false, error: 'Sign in did not return a valid session.' };
    },
    []
  );

  const signOut = useCallback(async () => {
    clearAiSuggestionCache();
    clearOrderLookupCache();
    clearTicketDraft();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setProfile(null);
    setProfileSetupError(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      role: profile?.role ?? null,
      isAdmin: profile?.role === 'admin',
      isAuthenticated: Boolean(session?.user),
      loading,
      supabaseConfigured: Boolean(supabase),
      profileSetupError,
      signUp,
      signIn,
      signOut,
      refreshProfile,
    }),
    [loading, profile, profileSetupError, refreshProfile, session, signIn, signOut, signUp]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
