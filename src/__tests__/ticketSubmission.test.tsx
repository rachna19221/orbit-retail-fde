import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MOCK_ORDERS } from '../data/mockOrders';
import {
  keywordFallbackCategorySuggester,
  suggestCategoryFromText,
  type CategorySuggester,
} from '../domain/categorySuggester';
import {
  clearOrderLookupCache,
  isValidOrderIdFormat,
  normalizeOrderId,
  ORDER_CACHE_TTL_MS,
  ORDER_INVALID_MESSAGE,
  ORDER_LOOKUP_DEBOUNCE_MS,
  ORDER_NETWORK_ERROR_MESSAGE,
  OrderLookupService,
} from '../domain/orderLookupService';
import type { RepoResult } from '../storage/supabaseTicketRepository';
import { clearTicketDraft, saveTicketDraft } from '../storage/draftStorage';
import type { Order, Ticket } from '../types/models';

const mockCreateTicket = vi.fn();
const mockLookupOrder = vi.fn();
const mockPushToast = vi.fn();

const mockAuthState = {
  session: null as { access_token: string } | null,
  user: { id: 'user-1', email: 'priya@example.com' },
  profile: {
    id: 'user-1',
    email: 'priya@example.com',
    fullName: 'Priya Sharma',
    role: 'customer' as const,
  },
};

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    createTicket: mockCreateTicket,
    lookupOrder: mockLookupOrder,
    pushToast: mockPushToast,
  }),
}));

import { NewTicketPage } from '../pages/NewTicketPage';

const SAMPLE_ORDER_WITH_REFUND: Order = MOCK_ORDERS.find(
  (o) => o.orderId === 'ORD-10004'
) as Order;

const SAMPLE_ORDER_NO_REFUND: Order = MOCK_ORDERS.find(
  (o) => o.orderId === 'ORD-10001'
) as Order;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderNewTicketPage(props?: {
  categorySuggester?: CategorySuggester;
  initialEntry?: string;
}) {
  return render(
    <MemoryRouter initialEntries={[props?.initialEntry ?? '/tickets/new']}>
      <NewTicketPage categorySuggester={props?.categorySuggester} />
    </MemoryRouter>
  );
}

describe('categorySuggester', () => {
  it('maps clear contextual phrases to the right Orbit Retail category', () => {
    expect(
      suggestCategoryFromText({ subject: 'Double charged on order', description: 'My payment deducted twice.' })
        .category
    ).toBe('Payment Issues');

    expect(
      suggestCategoryFromText({ subject: 'Refund pending', description: 'My refund delayed beyond 7 days.' })
        .category
    ).toBe('Refund Status');

    expect(
      suggestCategoryFromText({ subject: 'Unable to login', description: 'Password reset link expired.' })
        .category
    ).toBe('Login Issues');

    expect(
      suggestCategoryFromText({ subject: 'Delivery delayed', description: 'Parcel missing from tracking.' })
        .category
    ).toBe('Delivery Issues');

    expect(
      suggestCategoryFromText({ subject: 'Damaged product', description: 'Received a defective item.' })
        .category
    ).toBe('Product Issues');

    expect(
      suggestCategoryFromText({ subject: 'Cancel my order', description: 'Please stop before dispatch.' })
        .category
    ).toBe('Cancellation');

    expect(
      suggestCategoryFromText({ subject: 'Return item', description: 'Need to exchange product size.' })
        .category
    ).toBe('Return and Replacement');

    expect(
      suggestCategoryFromText({ subject: 'Wrong item sent', description: 'Item missing from order box.' })
        .category
    ).toBe('Order Issues');

    expect(
      suggestCategoryFromText({ subject: 'Store hours', description: 'General feedback about newsletter.' })
        .category
    ).toBe('Others');
  });

  it('leaves ambiguous closely-tied text unselected', () => {
    const res = suggestCategoryFromText({
      subject: 'Issue',
      description: 'Refund and cancel',
    });
    expect(res.category).toBeNull();
    expect(res.ambiguous).toBe(true);
  });

  it('returns null without ambiguity for short or empty text', () => {
    expect(suggestCategoryFromText({ subject: 'Hi', description: '' })).toEqual({
      category: null,
      reason: null,
      ambiguous: false,
      source: 'keyword-fallback',
    });
  });

  it('implements the async replaceable CategorySuggester interface', async () => {
    const result = await keywordFallbackCategorySuggester.suggest({
      subject: 'Refund pending',
      description: 'Waiting for my refund status update',
    });
    expect(result.category).toBe('Refund Status');
    expect(result.source).toBe('keyword-fallback');
  });
});

describe('OrderLookupService', () => {
  beforeEach(() => {
    clearOrderLookupCache();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('validates format locally and normalizes case and whitespace', () => {
    expect(normalizeOrderId('  ord-10001 ')).toBe('ORD-10001');
    expect(isValidOrderIdFormat('ord-10001')).toBe(true);
    expect(isValidOrderIdFormat('ORD-100001')).toBe(true);
    expect(isValidOrderIdFormat('ORD-10')).toBe(false);
    expect(isValidOrderIdFormat('ABC-10001')).toBe(false);
  });

  it('caches found orders in memory per user for max 60 seconds without touching web storage', async () => {
    const fetcher = vi.fn(async (): Promise<RepoResult<Order | null>> => ({
      ok: true,
      data: SAMPLE_ORDER_NO_REFUND,
    }));
    const service = new OrderLookupService({ fetcher, ttlMs: ORDER_CACHE_TTL_MS });

    const t0 = 1_000_000;
    const first = await service.lookup('user-a', 'ord-10001', { now: t0 });
    expect(first.status).toBe('valid');
    expect(first.status === 'valid' && first.fromCache).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Same user inside TTL -> cache hit
    const second = await service.lookup('user-a', 'ORD-10001', { now: t0 + 30_000 });
    expect(second.status).toBe('valid');
    expect(second.status === 'valid' && second.fromCache).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Different user -> cache miss (user-scoped isolation)
    const otherUser = await service.lookup('user-b', 'ORD-10001', { now: t0 + 30_000 });
    expect(otherUser.status).toBe('valid');
    expect(otherUser.status === 'valid' && otherUser.fromCache).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Past 60s TTL -> cache expired
    const expired = await service.lookup('user-a', 'ORD-10001', {
      now: t0 + ORDER_CACHE_TTL_MS + 1,
    });
    expect(expired.status).toBe('valid');
    expect(expired.status === 'valid' && expired.fromCache).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(3);

    // Cleared on logout / account switch
    clearOrderLookupCache();
    expect(service.getCached('user-a', 'ORD-10001', t0 + 1000)).toBeNull();

    // Never persisted to localStorage or sessionStorage
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('deduplicates concurrent in-flight requests for the same order ID', async () => {
    const req = deferred<RepoResult<Order | null>>();
    const fetcher = vi.fn(() => req.promise);
    const service = new OrderLookupService({ fetcher });

    const p1 = service.lookup('user-a', 'ORD-10001');
    const p2 = service.lookup('user-a', 'ord-10001 ');

    expect(fetcher).toHaveBeenCalledTimes(1);

    req.resolve({ ok: true, data: SAMPLE_ORDER_NO_REFUND });
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1.status).toBe('aborted');
    expect(r2.status).toBe('valid');
  });

  it('aborts superseded lookups and ignores stale out-of-order responses', async () => {
    const signals: AbortSignal[] = [];
    const req1 = deferred<RepoResult<Order | null>>();
    const req2 = deferred<RepoResult<Order | null>>();

    const fetcher = vi.fn((orderId: string, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return orderId === 'ORD-10001' ? req1.promise : req2.promise;
    });
    const service = new OrderLookupService({ fetcher });

    const p1 = service.lookup('user-a', 'ORD-10001');
    const p2 = service.lookup('user-a', 'ORD-10004');

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    // Newer finishes first, older finishes later
    req2.resolve({ ok: true, data: SAMPLE_ORDER_WITH_REFUND });
    const r2 = await p2;
    expect(r2.status).toBe('valid');

    req1.resolve({ ok: true, data: SAMPLE_ORDER_NO_REFUND });
    const r1 = await p1;
    expect(r1.status).toBe('aborted');
  });

  it('distinguishes invalid/inaccessible orders from network errors without disclosing ownership', async () => {
    const notFoundService = new OrderLookupService({
      fetcher: vi.fn(async () => ({ ok: true as const, data: null })),
    });
    const invalidRes = await notFoundService.lookup('user-a', 'ORD-99999');
    expect(invalidRes).toEqual({
      status: 'invalid',
      orderId: 'ORD-99999',
      message: ORDER_INVALID_MESSAGE,
    });

    const deniedService = new OrderLookupService({
      fetcher: vi.fn(async () => ({
        ok: false as const,
        error: { code: 'PERMISSION_DENIED' as const, message: 'Forbidden', retryable: false },
      })),
    });
    const deniedRes = await deniedService.lookup('user-a', 'ORD-10002');
    expect(deniedRes).toEqual({
      status: 'invalid',
      orderId: 'ORD-10002',
      message: ORDER_INVALID_MESSAGE,
    });

    const networkService = new OrderLookupService({
      fetcher: vi.fn(async () => ({
        ok: false as const,
        error: {
          code: 'STORAGE_UNAVAILABLE' as const,
          message: 'Network down',
          retryable: true,
        },
      })),
    });
    const netRes = await networkService.lookup('user-a', 'ORD-10001');
    expect(netRes).toEqual({
      status: 'network_error',
      orderId: 'ORD-10001',
      message: ORDER_NETWORK_ERROR_MESSAGE,
    });
  });
});

describe('NewTicketPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearOrderLookupCache();
    clearTicketDraft();
    window.localStorage.clear();
    mockAuthState.user = { id: 'user-1', email: 'priya@example.com' };
    mockAuthState.profile = {
      id: 'user-1',
      email: 'priya@example.com',
      fullName: 'Priya Sharma',
      role: 'customer',
    };
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders fields in the compact two-column layout order with read-only email and conditional Row 5', () => {
    renderNewTicketPage();

    const name = screen.getByLabelText(/Full Name/i) as HTMLInputElement;
    const email = screen.getByLabelText(/Email Address/i) as HTMLInputElement;
    const category = screen.getByLabelText(/Ticket Category/i);
    const orderId = screen.getByLabelText(/Order ID/i);
    const subject = screen.getByLabelText(/Subject/i);
    const description = screen.getByLabelText(/Issue Description/i);
    const cancelBtn = screen.getByRole('button', { name: /Cancel/i });
    const submitBtn = screen.getByRole('button', { name: /Submit Ticket/i });

    expect(name.value).toBe('Priya Sharma');
    expect(email.value).toBe('priya@example.com');
    expect(email.readOnly).toBe(true);

    const ordered = [name, email, category, orderId, subject, description, cancelBtn, submitBtn];
    for (let i = 0; i < ordered.length - 1; i++) {
      const relation = ordered[i].compareDocumentPosition(ordered[i + 1]);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    // Row 5 (Order Details & Refund Status) is collapsed when idle and non-refund
    expect(screen.queryByRole('heading', { name: /Order Details/i })).toBeNull();
    expect(screen.queryByRole('heading', { name: /Refund Status/i })).toBeNull();
  });

  it('starts fresh, removes obsolete draft key without touching auth or reply drafts, and makes zero initial calls (AC-001, AC-002, AC-008, AC-009)', () => {
    window.localStorage.setItem('sb-fpqjtwphrjimrwtsiclv-auth-token', '{"access_token":"keep-me"}');
    window.localStorage.setItem('orbit:reply_drafts:v1', '{"cust:ORB-1":"keep-reply"}');
    saveTicketDraft({
      customerName: 'Old Name',
      customerEmail: 'spoofed@evil.example',
      category: 'Refund Status',
      orderId: 'ORD-99999',
      subject: 'Old stale subject',
      description: 'Restored draft description text',
      submissionId: 'sub-draft-1',
      savedAt: new Date().toISOString(),
    });

    const spySuggester: CategorySuggester = {
      suggest: vi.fn(async () => ({
        category: 'Refund Status' as const,
        reason: 'refund',
        ambiguous: false,
        source: 'server-ai' as const,
      })),
    };

    renderNewTicketPage({ categorySuggester: spySuggester });

    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Priya Sharma');
    expect(screen.getByLabelText(/Email Address/i)).toHaveValue('priya@example.com');
    expect(screen.getByLabelText(/Ticket Category/i)).toHaveValue('');
    expect(screen.getByLabelText(/Order ID/i)).toHaveValue('');
    expect(screen.getByLabelText(/Subject/i)).toHaveValue('');
    expect(screen.getByLabelText(/Issue Description/i)).toHaveValue('');
    expect(screen.queryByText(/Your unsaved draft was restored/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Discard draft/i })).toBeNull();
    expect(screen.queryByText(/not found|couldn't find/i)).toBeNull();

    // Obsolete draft key removed without touching auth session or reply drafts
    expect(window.localStorage.getItem('orbit:draft:v1')).toBeNull();
    expect(window.localStorage.getItem('sb-fpqjtwphrjimrwtsiclv-auth-token')).toBe(
      '{"access_token":"keep-me"}'
    );
    expect(window.localStorage.getItem('orbit:reply_drafts:v1')).toBe(
      '{"cust:ORB-1":"keep-reply"}'
    );

    // Zero classification or order lookup requests on fresh load
    expect(spySuggester.suggest).not.toHaveBeenCalled();
    expect(mockLookupOrder).not.toHaveBeenCalled();
  });

  it('does not persist form data into localStorage or sessionStorage while typing', () => {
    renderNewTicketPage();
    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Temporary unsent subject' },
    });
    fireEvent.change(screen.getByLabelText(/Order ID/i), {
      target: { value: 'ORD-10001' },
    });
    expect(window.localStorage.getItem('orbit:draft:v1')).toBeNull();
    expect(window.sessionStorage.length).toBe(0);
  });

  it('does not call lookup for incomplete Order IDs, debounces 500ms, and deduplicates blur', async () => {
    vi.useFakeTimers();
    mockLookupOrder.mockResolvedValue({ ok: true, data: SAMPLE_ORDER_NO_REFUND });

    renderNewTicketPage();
    const orderInput = screen.getByLabelText(/Order ID/i);

    fireEvent.change(orderInput, { target: { value: 'ORD-10' } });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(mockLookupOrder).not.toHaveBeenCalled();

    // Enter complete valid format; wait less than debounce -> still 0 calls
    fireEvent.change(orderInput, { target: { value: 'ord-10001' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(mockLookupOrder).not.toHaveBeenCalled();

    // Blur triggers immediate validation once (cancels debounce)
    await act(async () => {
      fireEvent.blur(orderInput);
      await Promise.resolve();
    });
    expect(mockLookupOrder).toHaveBeenCalledTimes(1);
    expect(mockLookupOrder).toHaveBeenCalledWith('ORD-10001', expect.any(AbortSignal));

    // Advance past debounce & blur again -> deduplicated, still 1 call
    await act(async () => {
      vi.advanceTimersByTime(ORDER_LOOKUP_DEBOUNCE_MS + 200);
      fireEvent.blur(orderInput);
      await Promise.resolve();
    });
    expect(mockLookupOrder).toHaveBeenCalledTimes(1);
  });

  it('shows green verification, Order Details, and conditional Refund Status for valid order', async () => {
    vi.useFakeTimers();
    mockLookupOrder.mockResolvedValue({ ok: true, data: SAMPLE_ORDER_WITH_REFUND });

    renderNewTicketPage();
    const subjectInput = screen.getByLabelText(/Subject/i);
    const descriptionInput = screen.getByLabelText(/Issue Description/i);
    fireEvent.change(subjectInput, { target: { value: 'Refund pending on my order' } });
    fireEvent.blur(descriptionInput);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/^Suggested$/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Refund Status/i })).toBeInTheDocument();

    const orderInput = screen.getByLabelText(/Order ID/i);
    fireEvent.change(orderInput, { target: { value: 'ORD-10004' } });

    await act(async () => {
      vi.advanceTimersByTime(ORDER_LOOKUP_DEBOUNCE_MS);
      await Promise.resolve();
    });

    expect(screen.getByText(/Order verified/i)).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_ORDER_WITH_REFUND.refund!.id)).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_ORDER_WITH_REFUND.shippingCity)).toBeInTheDocument();
  });

  it('clears previous order details on invalid order and blocks submit with exact message', async () => {
    mockLookupOrder
      .mockResolvedValueOnce({ ok: true, data: SAMPLE_ORDER_NO_REFUND })
      .mockResolvedValueOnce({ ok: true, data: null });

    renderNewTicketPage();

    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Delivery delayed' },
    });
    const descriptionInput = screen.getByLabelText(/Issue Description/i);
    fireEvent.change(descriptionInput, {
      target: { value: 'My package has not arrived yet.' },
    });
    fireEvent.blur(descriptionInput);

    const orderInput = screen.getByLabelText(/Order ID/i);
    fireEvent.change(orderInput, { target: { value: 'ORD-10001' } });
    fireEvent.blur(orderInput);

    await screen.findByText(/Order verified/i);
    expect(screen.getByText(SAMPLE_ORDER_NO_REFUND.shippingCity)).toBeInTheDocument();

    // Change to non-existent order ID -> previous details cleared immediately
    fireEvent.change(orderInput, { target: { value: 'ORD-99999' } });
    expect(screen.queryByText(SAMPLE_ORDER_NO_REFUND.shippingCity)).toBeNull();

    fireEvent.blur(orderInput);
    await screen.findByText(ORDER_INVALID_MESSAGE);

    fireEvent.click(screen.getByRole('button', { name: /Submit Ticket/i }));
    expect(mockCreateTicket).not.toHaveBeenCalled();
  });

  it('shows distinct network error with inline Retry button', async () => {
    mockLookupOrder
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'STORAGE_UNAVAILABLE', message: 'Offline', retryable: true },
      })
      .mockResolvedValueOnce({ ok: true, data: SAMPLE_ORDER_NO_REFUND });

    renderNewTicketPage();
    const orderInput = screen.getByLabelText(/Order ID/i);
    fireEvent.change(orderInput, { target: { value: 'ORD-10001' } });
    fireEvent.blur(orderInput);

    await screen.findByText(ORDER_NETWORK_ERROR_MESSAGE);
    const retryBtn = screen.getByRole('button', { name: /^Retry$/i });
    fireEvent.click(retryBtn);

    await screen.findByText(/Order verified/i);
    expect(mockLookupOrder).toHaveBeenCalledTimes(2);
  });

  it('respects permanent manual category override and supports Suggest again', async () => {
    renderNewTicketPage();

    const subjectInput = screen.getByLabelText(/Subject/i);
    const descriptionInput = screen.getByLabelText(/Issue Description/i);
    fireEvent.change(subjectInput, { target: { value: 'Refund pending' } });
    fireEvent.blur(descriptionInput);

    await screen.findByText(/^Suggested$/i);
    const combobox = screen.getByLabelText(/Ticket Category/i) as HTMLInputElement;
    expect(combobox.value).toBe('Refund Status');

    // Manual override to Product Issues
    fireEvent.focus(combobox);
    fireEvent.change(combobox, { target: { value: 'Product' } });
    const productOption = await screen.findByRole('option', { name: /Product Issues/i });
    fireEvent.mouseDown(productOption);

    expect(screen.queryByText(/^Suggested$/i)).toBeNull();
    expect(combobox.value).toBe('Product Issues');

    // Further typing + blur must NOT overwrite manual selection
    fireEvent.change(subjectInput, { target: { value: 'Double charged twice on my card' } });
    fireEvent.blur(descriptionInput);
    await act(async () => {
      await Promise.resolve();
    });
    expect(combobox.value).toBe('Product Issues');

    // Clicking "Suggest again" re-enables suggestion
    fireEvent.click(screen.getByRole('button', { name: /Suggest again/i }));
    await waitFor(() => {
      expect(combobox.value).toBe('Payment Issues');
    });
    expect(screen.getByText(/^Suggested$/i)).toBeInTheDocument();
  });

  it('displays AI Suggested when a server-ai suggester provides the match', async () => {
    const aiSuggester: CategorySuggester = {
      suggest: vi.fn(async () => ({
        category: 'Payment Issues' as const,
        reason: 'duplicate charge',
        ambiguous: false,
        source: 'server-ai' as const,
      })),
    };

    renderNewTicketPage({ categorySuggester: aiSuggester });
    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Charged twice on card' },
    });
    // Must NOT call suggester while merely typing
    expect(aiSuggester.suggest).not.toHaveBeenCalled();

    fireEvent.blur(screen.getByLabelText(/Issue Description/i));

    await screen.findByText(/^AI Suggested$/i);
    expect(screen.getByLabelText(/Ticket Category/i)).toHaveValue('Payment Issues');
    expect(aiSuggester.suggest).toHaveBeenCalledTimes(1);
  });

  it('hides submission UUID, error codes, Retry Save, and Copy Details on validation errors', async () => {
    renderNewTicketPage();

    fireEvent.click(screen.getByRole('button', { name: /Submit Ticket/i }));

    await screen.findByText(/Please select a ticket category/i);
    expect(screen.getByLabelText(/Ticket Category/i)).toHaveFocus();

    const pageText = document.body.textContent ?? '';
    expect(pageText).not.toMatch(/sub-[0-9a-f-]{6,}/i);
    expect(pageText).not.toMatch(/VALIDATION_ERROR/);
    expect(pageText).not.toMatch(/preserved below/i);
    expect(screen.queryByRole('button', { name: /Retry Save/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy Details/i })).toBeNull();
  });

  it('submits valid ticket cleanly and shows confirmation without internal submission ID', async () => {
    mockLookupOrder.mockResolvedValue({ ok: true, data: SAMPLE_ORDER_NO_REFUND });
    const savedTicket: Ticket = {
      id: 'ORB-2026-00042',
      submissionId: 'sub-secret-uuid',
      customerId: 'user-1',
      customerName: 'Priya Sharma',
      customerEmail: 'priya@example.com',
      category: 'Delivery Issues',
      orderId: 'ORD-10001',
      orderDetails: null,
      refundStatus: null,
      subject: 'Delivery delayed',
      description: 'My package has been stuck in transit for four days.',
      status: 'Open',
      assignedAgentId: null,
      messages: [],
      activityHistory: [],
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-21T10:00:00.000Z',
      firstResponseAt: null,
      resolvedAt: null,
      version: 1,
    };
    mockCreateTicket.mockResolvedValue({
      ok: true,
      data: { ticket: savedTicket, duplicate: false },
    });

    renderNewTicketPage();
    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Delivery delayed' },
    });
    const descriptionInput = screen.getByLabelText(/Issue Description/i);
    fireEvent.change(descriptionInput, {
      target: { value: 'My package has been stuck in transit for four days.' },
    });
    fireEvent.blur(descriptionInput);

    const orderInput = screen.getByLabelText(/Order ID/i);
    fireEvent.change(orderInput, { target: { value: 'ord-10001' } });
    fireEvent.blur(orderInput);
    await screen.findByText(/Order verified/i);

    fireEvent.click(screen.getByRole('button', { name: /Submit Ticket/i }));

    await screen.findByText('ORB-2026-00042');
    expect(document.body.textContent ?? '').not.toContain('sub-secret-uuid');
    expect(mockCreateTicket).toHaveBeenCalledTimes(1);
    expect(mockCreateTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        customerName: 'Priya Sharma',
        customerEmail: 'priya@example.com',
        category: 'Delivery Issues',
        orderId: 'ORD-10001',
      }),
      expect.any(Function)
    );

    // Clicking "Raise another ticket" displays a completely clean form (AC-003, AC-005)
    fireEvent.click(screen.getByRole('button', { name: /Raise another ticket/i }));
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Priya Sharma');
    expect(screen.getByLabelText(/Email Address/i)).toHaveValue('priya@example.com');
    expect(screen.getByLabelText(/Ticket Category/i)).toHaveValue('');
    expect(screen.getByLabelText(/Order ID/i)).toHaveValue('');
    expect(screen.getByLabelText(/Subject/i)).toHaveValue('');
    expect(screen.getByLabelText(/Issue Description/i)).toHaveValue('');
    expect(screen.queryByText(/^Suggested$/i)).toBeNull();
  });

  it('preserves entered details and submissionId for idempotent retry when submission fails (AC-004)', async () => {
    mockLookupOrder.mockResolvedValue({ ok: true, data: SAMPLE_ORDER_NO_REFUND });
    mockCreateTicket.mockResolvedValue({
      ok: false,
      error: { code: 'STORAGE_UNAVAILABLE', message: 'Temporary outage', retryable: true },
    });

    renderNewTicketPage();
    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Delivery delayed' },
    });
    const descriptionInput = screen.getByLabelText(/Issue Description/i);
    fireEvent.change(descriptionInput, {
      target: { value: 'Still waiting for delivery confirmation.' },
    });
    fireEvent.blur(descriptionInput);
    const orderInput = screen.getByLabelText(/Order ID/i);
    fireEvent.change(orderInput, { target: { value: 'ORD-10001' } });
    fireEvent.blur(orderInput);
    await screen.findByText(/Order verified/i);

    fireEvent.click(screen.getByRole('button', { name: /Submit Ticket/i }));
    await screen.findByText(/could not submit your ticket right now/i);

    expect(screen.getByLabelText(/Subject/i)).toHaveValue('Delivery delayed');
    expect(screen.getByLabelText(/Issue Description/i)).toHaveValue(
      'Still waiting for delivery confirmation.'
    );
    expect(screen.getByLabelText(/Order ID/i)).toHaveValue('ORD-10001');

    const firstSubId = mockCreateTicket.mock.calls[0][0].submissionId;
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));
    await waitFor(() => expect(mockCreateTicket).toHaveBeenCalledTimes(2));
    expect(mockCreateTicket.mock.calls[1][0].submissionId).toBe(firstSubId);
  });

  it('clears Customer A data and ignores late async responses when switching to Customer B (AC-006, AC-007)', async () => {
    const pendingOrder = deferred<RepoResult<Order | null>>();
    mockLookupOrder.mockImplementation(() => pendingOrder.promise);

    const { rerender } = render(
      <MemoryRouter initialEntries={['/tickets/new']}>
        <NewTicketPage />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Customer A private issue' },
    });
    fireEvent.change(screen.getByLabelText(/Issue Description/i), {
      target: { value: 'Sensitive details belonging only to Customer A.' },
    });
    const orderInput = screen.getByLabelText(/Order ID/i);
    fireEvent.change(orderInput, { target: { value: 'ORD-10001' } });
    fireEvent.blur(orderInput);
    await waitFor(() => expect(mockLookupOrder).toHaveBeenCalledTimes(1));

    // Switch authenticated user to Customer B while lookup is still in flight
    mockAuthState.user = { id: 'user-2', email: 'rohan@example.com' };
    mockAuthState.profile = {
      id: 'user-2',
      email: 'rohan@example.com',
      fullName: 'Rohan Mehta',
      role: 'customer',
    };
    rerender(
      <MemoryRouter initialEntries={['/tickets/new']}>
        <NewTicketPage />
      </MemoryRouter>
    );

    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Rohan Mehta');
    expect(screen.getByLabelText(/Email Address/i)).toHaveValue('rohan@example.com');
    expect(screen.getByLabelText(/Subject/i)).toHaveValue('');
    expect(screen.getByLabelText(/Issue Description/i)).toHaveValue('');
    expect(screen.getByLabelText(/Order ID/i)).toHaveValue('');

    // Resolve stale Customer A lookup — must NOT repopulate Customer B's form
    await act(async () => {
      pendingOrder.resolve({ ok: true, data: SAMPLE_ORDER_NO_REFUND });
      await Promise.resolve();
    });
    expect(screen.queryByText(/Order verified/i)).toBeNull();
    expect(screen.queryByText(SAMPLE_ORDER_NO_REFUND.shippingCity)).toBeNull();
  });

  it('keeps entered text intact if the category suggester fails', async () => {
    const failingSuggester: CategorySuggester = {
      suggest: vi.fn(async () => {
        throw new Error('Service unavailable');
      }),
    };

    renderNewTicketPage({ categorySuggester: failingSuggester });
    fireEvent.change(screen.getByLabelText(/Subject/i), {
      target: { value: 'Need help with order' },
    });
    fireEvent.blur(screen.getByLabelText(/Issue Description/i));

    await waitFor(() => expect(failingSuggester.suggest).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText(/Subject/i)).toHaveValue('Need help with order');
    expect(screen.getByLabelText(/Ticket Category/i)).toHaveValue('');
  });
});
