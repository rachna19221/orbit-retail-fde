import { STORAGE_KEYS } from '../config/constants';
import type { TicketDraft } from '../types/models';

/**
 * Lightweight browser-local draft store for unsubmitted form & reply text only.
 * No ticket records, customer accounts, or auth roles are stored in localStorage.
 */
function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readTicketDraft(): TicketDraft | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEYS.DRAFT);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TicketDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      customerName: typeof parsed.customerName === 'string' ? parsed.customerName : '',
      customerEmail: typeof parsed.customerEmail === 'string' ? parsed.customerEmail : '',
      category: typeof parsed.category === 'string' ? (parsed.category as TicketDraft['category']) : '',
      orderId: typeof parsed.orderId === 'string' ? parsed.orderId : '',
      subject: typeof parsed.subject === 'string' ? parsed.subject : '',
      description: typeof parsed.description === 'string' ? parsed.description : '',
      submissionId: typeof parsed.submissionId === 'string' ? parsed.submissionId : '',
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveTicketDraft(draft: TicketDraft): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEYS.DRAFT, JSON.stringify(draft));
  } catch {
    // Non-fatal: drafts stay in memory if storage is blocked
  }
}

export function clearTicketDraft(): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEYS.DRAFT);
  } catch {
    // Ignore storage cleanup error
  }
}

export function readReplyDraft(key: string): string {
  const storage = getSafeLocalStorage();
  if (!storage) return '';
  try {
    const raw = storage.getItem(STORAGE_KEYS.REPLY_DRAFTS);
    if (!raw) return '';
    const map = JSON.parse(raw) as Record<string, string>;
    return typeof map?.[key] === 'string' ? map[key] : '';
  } catch {
    return '';
  }
}

export function saveReplyDraft(key: string, body: string): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(STORAGE_KEYS.REPLY_DRAFTS);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (!body.trim()) {
      delete map[key];
    } else {
      map[key] = body;
    }
    storage.setItem(STORAGE_KEYS.REPLY_DRAFTS, JSON.stringify(map));
  } catch {
    // Ignore storage error
  }
}
