import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Menu, WifiOff, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { ToastViewport } from '../shared/ToastViewport';

export function AppLayout({ children }: { children: ReactNode }) {
  const { isAuthenticated, isAdmin, signOut, profileSetupError } = useAuth();
  const { dbError, isOnline, pushToast } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 ${
      isActive
        ? 'text-[#0B1F3A] border-b-2 border-[#2563EB]'
        : 'text-slate-600 hover:text-[#0B1F3A]'
    }`;

  const handleSignOut = async () => {
    setMobileMenuOpen(false);
    await signOut();
    pushToast({ tone: 'info', title: 'Signed out' });
    navigate('/', { replace: true });
  };

  const navItems = isAuthenticated
    ? isAdmin
      ? [
          { to: '/admin', label: 'Queue', end: true },
          { to: '/admin/overview', label: 'Overview', end: false },
        ]
      : [
          { to: '/', label: 'Home', end: true },
          { to: '/tickets/new', label: 'Raise Ticket', end: false },
          { to: '/my-tickets', label: 'My Tickets', end: false },
        ]
    : [
        { to: '/', label: 'Home', end: true },
        { to: '/#categories', label: 'Support Categories', end: false },
      ];

  const bannerError = profileSetupError ?? (dbError ? dbError.message : null);

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-[#0B1F3A]">
      {/* Clean 3-zone Top Bar adapting by auth state */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single wordmark */}
          <Link
            to={isAdmin ? '/admin' : '/'}
            className="text-lg font-bold tracking-tight text-[#0B1F3A] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#2563EB] rounded"
          >
            Orbit Retail
          </Link>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-7">
            {navItems.map((item) =>
              item.to.startsWith('/#') ? (
                <a
                  key={item.to}
                  href={item.to}
                  className="text-sm font-medium text-slate-600 hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0 py-1"
                >
                  {item.label}
                </a>
              ) : (
                <NavLink key={item.to} to={item.to} end={item.end} className={navLinkClass}>
                  {item.label}
                </NavLink>
              )
            )}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-3 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="hidden sm:inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#0B1F3A] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                Sign Out
              </button>
            ) : (
              <Link
                to="/login"
                className="hidden sm:inline-flex items-center justify-center rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                Sign In
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
              className="inline-flex md:hidden items-center justify-center rounded-lg p-2 text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile"
            className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1"
          >
            {navItems.map((item) =>
              item.to.startsWith('/#') ? (
                <a
                  key={item.to}
                  href={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className="block rounded-lg px-3 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-slate-100"
                >
                  {item.label}
                </a>
              ) : (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className="block rounded-lg px-3 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-slate-100"
                >
                  {item.label}
                </Link>
              )
            )}
            <div className="border-t border-slate-100 pt-2 mt-2">
              {isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="block w-full rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-red-700 hover:bg-red-50"
                >
                  Sign Out
                </button>
              ) : (
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="block rounded-lg bg-[#2563EB] px-3 py-2.5 text-center text-sm font-semibold text-white hover:bg-[#1D4ED8]"
                >
                  Sign In
                </Link>
              )}
            </div>
          </nav>
        )}
      </header>

      {/* Non-blocking operational banners */}
      {!isOnline && (
        <div
          role="status"
          className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
        >
          <div className="mx-auto flex max-w-7xl items-center gap-2.5">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              You are offline. Reconnect to load tickets or save updates to Supabase.
            </span>
          </div>
        </div>
      )}

      {isAuthenticated && bannerError && (
        <div
          role="alert"
          className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900"
        >
          <div className="mx-auto flex max-w-7xl items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bannerError}</span>
          </div>
        </div>
      )}

      <main className="flex-1">{children}</main>

      <footer className="mt-16 border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            Orbit Retail Support Portal · Multi-user support powered by Supabase Auth and PostgreSQL.
          </p>
          <div className="flex items-center gap-5 shrink-0">
            {isAuthenticated ? (
              isAdmin ? (
                <>
                  <Link to="/admin" className="hover:text-[#0B1F3A] whitespace-nowrap">
                    Ticket Queue
                  </Link>
                  <Link to="/admin/overview" className="hover:text-[#0B1F3A] whitespace-nowrap">
                    Overview
                  </Link>
                </>
              ) : (
                <>
                  <Link to="/tickets/new" className="hover:text-[#0B1F3A] whitespace-nowrap">
                    Raise a Ticket
                  </Link>
                  <Link to="/my-tickets" className="hover:text-[#0B1F3A] whitespace-nowrap">
                    My Tickets
                  </Link>
                </>
              )
            ) : (
              <>
                <Link to="/login" className="hover:text-[#0B1F3A] whitespace-nowrap">
                  Sign In
                </Link>
                <Link to="/signup" className="hover:text-[#0B1F3A] whitespace-nowrap">
                  Create Account
                </Link>
              </>
            )}
          </div>
        </div>
      </footer>

      <ToastViewport />
    </div>
  );
}
