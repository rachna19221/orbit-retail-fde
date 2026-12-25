import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

function AuthLoadingScreen() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-20 text-center">
      <div className="inline-block h-7 w-7 animate-spin rounded-full border-2 border-slate-300 border-t-[#2563EB]" />
      <p className="mt-3 text-sm text-slate-600">Checking your session…</p>
    </div>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) return <AuthLoadingScreen />;

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { isAuthenticated, isAdmin, loading, profileSetupError, user } = useAuth();
  const location = useLocation();

  if (loading) return <AuthLoadingScreen />;

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-700">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-[#0B1F3A]">Admin access required</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {profileSetupError
              ? profileSetupError
              : `Your signed-in account (${user?.email ?? 'customer'}) does not have administrator privileges for the Orbit Retail console.`}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              to="/my-tickets"
              className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Go to My Tickets
            </Link>
            <Link
              to="/"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
            >
              Customer Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
