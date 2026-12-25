import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function NotFoundPage() {
  const { isAuthenticated, isAdmin } = useAuth();

  return (
    <div className="mx-auto max-w-xl px-4 py-20 text-center">
      <div className="rounded-xl border border-slate-200 bg-white p-10">
        <p className="font-mono text-sm font-semibold text-[#2563EB]">404</p>
        <h1 className="mt-2 text-2xl font-bold text-[#0B1F3A]">Page not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          The page you are looking for does not exist in the Orbit Retail support portal.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to="/"
            className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
          >
            Customer Home
          </Link>
          {isAuthenticated ? (
            <Link
              to={isAdmin ? '/admin' : '/my-tickets'}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
            >
              {isAdmin ? 'Admin Queue' : 'My Tickets'}
            </Link>
          ) : (
            <Link
              to="/login"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
            >
              Sign In
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
