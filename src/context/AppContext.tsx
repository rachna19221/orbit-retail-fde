import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '../lib/supabaseClient';
import {
  defaultSupabaseTicketRepository,
  exportTicketsToCsv,
  exportTicketsToJson,
  type RepoResult,
} from '../storage/supabaseTicketRepository';
import { clearOrderLookupCache } from '../domain/orderLookupService';
import { useAuth } from './AuthContext';
import type { AppError, CreateTicketInput, Order, Ticket } from '../types/models';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
}

interface AppContextValue {
  tickets: Ticket[];
  dbError: AppError | null;
  isOnline: boolean;
  lastSyncedAt: string | null;
  loading: boolean;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
  refreshTickets: () => Promise<void>;
  lookupOrder: (orderId: string, signal?: AbortSignal) => Promise<RepoResult<Order | null>>;
  createTicket: (
    input: Omit<CreateTicketInput, 'customerId'>,
    onRetryProgress?: (attempt: number, maxRetries: number, delayMs: number) => void
  ) => Promise<RepoResult<{ ticket: Ticket; duplicate: boolean }>>;
  addCustomerReply: (
    ticketId: string,
    body: string,
    expectedVersion: number
  ) => Promise<RepoResult<Ticket>>;
  claimTicket: (ticketId: string, expectedVersion: number) => Promise<RepoResult<Ticket>>;
  replyToTicket: (
    ticketId: string,
    body: string,
    expectedVersion: number
  ) => Promise<RepoResult<Ticket>>;
  resolveTicket: (
    ticketId: string,
    resolutionBody: string,
    expectedVersion: number
  ) => Promise<RepoResult<Ticket>>;
  fetchTicketById: (id: string) => Promise<RepoResult<Ticket>>;
  exportJson: () => string;
  exportCsv: () => string;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const repo = defaultSupabaseTicketRepository;

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [dbError, setDbError] = useState<AppError | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshTickets = useCallback(async () => {
    if (!isAuthenticated || !user) {
      setTickets([]);
      setDbError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    const res = await repo.fetchTickets();
    if (res.ok) {
      setTickets(res.data);
      setDbError(null);
      setLastSyncedAt(new Date().toISOString());
    } else {
      setDbError(res.error);
    }
    setLoading(false);
  }, [isAuthenticated, repo, user]);

  // Fetch tickets and reset order cache whenever auth state settles or signed-in user changes
  useEffect(() => {
    if (authLoading) return;
    clearOrderLookupCache();
    if (!isAuthenticated || !user) {
      setTickets([]);
      setDbError(null);
      setLastSyncedAt(null);
      setLoading(false);
      return;
    }
    void refreshTickets();
  }, [authLoading, isAuthenticated, refreshTickets, user?.id]);

  // Subscribe to RLS-enforced Supabase Realtime updates for live cross-device sync
  useEffect(() => {
    if (!supabase || !isAuthenticated || !user) return;

    const channel = supabase
      .channel(`orbit-tickets-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tickets' },
        () => {
          void refreshTickets();
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'ticket_messages' },
        () => {
          void refreshTickets();
        }
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [isAuthenticated, refreshTickets, user]);

  // Online / offline status listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (isAuthenticated) {
        void refreshTickets();
      }
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isAuthenticated, refreshTickets]);

  const upsertTicketInState = useCallback((updated: Ticket) => {
    setTickets((prev) => {
      const idx = prev.findIndex((t) => t.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
    setLastSyncedAt(new Date().toISOString());
    setDbError(null);
  }, []);

  const createTicket = useCallback(
    async (
      input: Omit<CreateTicketInput, 'customerId'>,
      onRetryProgress?: (attempt: number, maxRetries: number, delayMs: number) => void
    ) => {
      const res = await repo.executeWithRetry(() => repo.createTicket(input), onRetryProgress);
      if (res.ok) {
        upsertTicketInState(res.data.ticket);
      }
      return res;
    },
    [repo, upsertTicketInState]
  );

  const addCustomerReply = useCallback(
    async (ticketId: string, body: string, expectedVersion: number) => {
      const res = await repo.executeWithRetry(() =>
        repo.addCustomerReply(ticketId, body, expectedVersion)
      );
      if (res.ok) {
        upsertTicketInState(res.data);
      }
      return res;
    },
    [repo, upsertTicketInState]
  );

  const claimTicket = useCallback(
    async (ticketId: string, expectedVersion: number) => {
      const res = await repo.executeWithRetry(() => repo.adminClaimTicket(ticketId, expectedVersion));
      if (res.ok) {
        upsertTicketInState(res.data);
      }
      return res;
    },
    [repo, upsertTicketInState]
  );

  const replyToTicket = useCallback(
    async (ticketId: string, body: string, expectedVersion: number) => {
      const res = await repo.executeWithRetry(() =>
        repo.adminReplyTicket(ticketId, body, expectedVersion)
      );
      if (res.ok) {
        upsertTicketInState(res.data);
      }
      return res;
    },
    [repo, upsertTicketInState]
  );

  const resolveTicket = useCallback(
    async (ticketId: string, resolutionBody: string, expectedVersion: number) => {
      const res = await repo.executeWithRetry(() =>
        repo.adminResolveTicket(ticketId, resolutionBody, expectedVersion)
      );
      if (res.ok) {
        upsertTicketInState(res.data);
      }
      return res;
    },
    [repo, upsertTicketInState]
  );

  const value = useMemo<AppContextValue>(
    () => ({
      tickets,
      dbError,
      isOnline,
      lastSyncedAt,
      loading,
      toasts,
      pushToast,
      dismissToast,
      refreshTickets,
      lookupOrder: (orderId: string, signal?: AbortSignal) => repo.lookupOrder(orderId, signal),
      createTicket,
      addCustomerReply,
      claimTicket,
      replyToTicket,
      resolveTicket,
      fetchTicketById: (id: string) => repo.fetchTicketById(id),
      exportJson: () => exportTicketsToJson(tickets),
      exportCsv: () => exportTicketsToCsv(tickets),
    }),
    [
      addCustomerReply,
      claimTicket,
      createTicket,
      dbError,
      dismissToast,
      isOnline,
      lastSyncedAt,
      loading,
      pushToast,
      refreshTickets,
      replyToTicket,
      repo,
      resolveTicket,
      tickets,
      toasts,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
