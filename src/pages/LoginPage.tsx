import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

function getSafeRedirectPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

export function LoginPage() {
  const { signIn, isAuthenticated, isAdmin, loading, supabaseConfigured } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = getSafeRedirectPath((location.state as { from?: unknown } | null)?.from);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!loading && isAuthenticated) {
    const dest = fromPath ?? (isAdmin ? '/admin' : '/my-tickets');
    return <Navigate to={dest} replace />;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Enter both your email address and password.');
      return;
    }

    setError('');
    setSubmitting(true);
    const result = await signIn({ email: trimmedEmail, password });
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error ?? 'Unable to sign in. Check your email and password.');
      return;
    }

    if (fromPath) {
      if (fromPath.startsWith('/admin') && result.role !== 'admin') {
        navigate('/my-tickets', { replace: true });
      } else {
        navigate(fromPath, { replace: true });
      }
      return;
    }

    navigate(result.role === 'admin' ? '/admin' : '/my-tickets', { replace: true });
  };

  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <div className="rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-2.5 text-[#0B1F3A]">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
            <LogIn className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Sign in to Orbit Retail</h1>
            <p className="text-xs text-slate-500">Access your tickets and order support updates</p>
          </div>
        </div>

        {!supabaseConfigured && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Supabase environment variables are not detected. Configure{' '}
              <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> in Secrets.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-[#0B1F3A]">
              Email Address
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError('');
              }}
              placeholder="you@example.com"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-[#0B1F3A]">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError('');
              }}
              placeholder="Enter your password"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-[#0B1F3A] focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !supabaseConfigured}
            className="w-full rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            {submitting ? 'Signing in…' : 'Sign In'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          New to Orbit Retail?{' '}
          <Link
            to="/signup"
            state={fromPath ? { from: fromPath } : undefined}
            className="font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline"
          >
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
