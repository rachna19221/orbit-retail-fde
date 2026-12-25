import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  ALL_TICKET_CATEGORIES,
  FIELD_LIMITS,
  NOT_APPLICABLE_ORDER_ID,
  REFUND_RELEVANT_CATEGORIES,
} from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { buildOrderSnapshot } from '../data/mockOrders';
import {
  attachClassificationToTicket,
  createServerAiCategorySuggester,
} from '../domain/aiCategoryClient';
import { type CategorySuggester } from '../domain/categorySuggester';
import { formatCurrency, formatShortDate } from '../domain/metrics';
import {
  isNotApplicableOrderId,
  isValidOrderIdFormat,
  normalizeOrderId,
  ORDER_FORMAT_ERROR_MESSAGE,
  ORDER_INVALID_MESSAGE,
  ORDER_LOOKUP_DEBOUNCE_MS,
  orderLookupCache,
  OrderLookupService,
  type OrderLookupOutcome,
  type OrderLookupStatus,
} from '../domain/orderLookupService';
import { generateId, isOrderRequiredCategory } from '../domain/validation';
import { clearTicketDraft } from '../storage/draftStorage';
import type { AppError, Order, Ticket, TicketCategory } from '../types/models';
import { CategoryCombobox } from '../components/shared/CategoryCombobox';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { OrderSummaryPanel } from '../components/shared/OrderSummaryPanel';
import { RefundStatusLabel } from '../components/shared/StatusText';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const SYSTEM_ERROR_CODES = new Set<AppError['code']>([
  'STORAGE_UNAVAILABLE',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'TRANSIENT_FAILURE',
  'QUOTA_EXCEEDED',
  'CORRUPTED_DATA',
]);

export interface NewTicketPageProps {
  categorySuggester?: CategorySuggester;
  orderLookupService?: OrderLookupService;
}

export function NewTicketPage({
  categorySuggester: injectedCategorySuggester,
  orderLookupService: injectedOrderLookupService,
}: NewTicketPageProps = {}) {
  const { profile, session, user } = useAuth();
  const { createTicket, lookupOrder, pushToast } = useApp();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const defaultName = profile?.fullName || '';
  const defaultEmail = profile?.email || user?.email || '';

  const initialCategoryParam = searchParams.get('category') as TicketCategory | null;
  const validInitialCategory: TicketCategory | '' =
    initialCategoryParam && ALL_TICKET_CATEGORIES.includes(initialCategoryParam)
      ? initialCategoryParam
      : '';

  // Keep lookup fetcher ref fresh so the memoized OrderLookupService preserves
  // active request sequence numbers and in-flight deduplication across renders.
  const lookupOrderRef = useRef(lookupOrder);
  lookupOrderRef.current = lookupOrder;

  const accessTokenRef = useRef<string | null | undefined>(session?.access_token);
  accessTokenRef.current = session?.access_token;
  const userIdRef = useRef<string | null | undefined>(user?.id);
  userIdRef.current = user?.id;

  const categorySuggester = useMemo(
    () =>
      injectedCategorySuggester ??
      createServerAiCategorySuggester({
        getAccessToken: () => accessTokenRef.current,
        getUserId: () => userIdRef.current,
      }),
    [injectedCategorySuggester]
  );

  const orderLookupService = useMemo(
    () =>
      injectedOrderLookupService ??
      new OrderLookupService({
        fetcher: (orderId, signal) => lookupOrderRef.current(orderId, signal),
        cache: orderLookupCache,
      }),
    [injectedOrderLookupService]
  );

  // Form fields in strict logical order:
  // Full Name -> Email Address -> Subject -> Issue Description -> Ticket Category -> Order ID
  const [submissionId, setSubmissionId] = useState<string>(() => generateId('sub'));
  const [customerName, setCustomerName] = useState<string>(defaultName);
  const [subject, setSubject] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [category, setCategory] = useState<TicketCategory | ''>(validInitialCategory);
  const [orderId, setOrderId] = useState<string>('');

  // Category suggestion state (manual override prevents future auto-overwrites)
  const [categoryOverridden, setCategoryOverridden] = useState<boolean>(
    Boolean(validInitialCategory)
  );
  const [isSuggestedCategory, setIsSuggestedCategory] = useState<boolean>(false);
  const [suggestionSource, setSuggestionSource] = useState<'keyword-fallback' | 'server-ai'>(
    'keyword-fallback'
  );
  const [suggestionLoading, setSuggestionLoading] = useState<boolean>(false);
  const [suggestionFeedback, setSuggestionFeedback] = useState<string | null>(null);

  // Real-time Order ID validation state
  const [matchedOrder, setMatchedOrder] = useState<Order | null>(null);
  const [orderLookupStatus, setOrderLookupStatus] = useState<OrderLookupStatus>('idle');
  const [orderLookupMessage, setOrderLookupMessage] = useState<string | null>(null);

  // Validation, submission, and dialog state
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [retryStatus, setRetryStatus] = useState<string | null>(null);
  const [systemError, setSystemError] = useState<AppError | null>(null);
  const [confirmedTicket, setConfirmedTicket] = useState<Ticket | null>(null);
  const [duplicateCandidate, setDuplicateCandidate] = useState<Ticket | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState<boolean>(false);

  const submittingRef = useRef(false);
  const nameDirtyRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const lastValidatedOrderIdRef = useRef<string | null>(null);
  const activeLookupOrderIdRef = useRef<string | null>(null);
  const currentOrderIdRef = useRef<string>('');
  const suggestionSeqRef = useRef(0);
  const lastSuggestedKeyRef = useRef<string | null>(null);
  const formSessionRef = useRef(0);
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const prevLocationKeyRef = useRef<string>(location.key);

  currentOrderIdRef.current = orderId;

  const nameRef = useRef<HTMLInputElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const categoryRef = useRef<HTMLInputElement>(null);
  const orderIdRef = useRef<HTMLInputElement>(null);

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const resetForm = useCallback(
    (options?: {
      initialCategory?: TicketCategory | '';
      nextName?: string;
      keepConfirmed?: boolean;
    }) => {
      clearPendingDebounce();
      orderLookupService.cancelActive();
      suggestionSeqRef.current += 1;
      lastSuggestedKeyRef.current = null;
      formSessionRef.current += 1;
      lastValidatedOrderIdRef.current = null;
      activeLookupOrderIdRef.current = null;
      currentOrderIdRef.current = '';
      submittingRef.current = false;
      nameDirtyRef.current = false;

      const nextCategory = options?.initialCategory ?? '';
      setCustomerName(options?.nextName ?? defaultName);
      setSubject('');
      setDescription('');
      setCategory(nextCategory);
      setCategoryOverridden(Boolean(nextCategory));
      setIsSuggestedCategory(false);
      setSuggestionSource('keyword-fallback');
      setSuggestionLoading(false);
      setSuggestionFeedback(null);
      setOrderId('');
      setMatchedOrder(null);
      setOrderLookupStatus('idle');
      setOrderLookupMessage(null);
      setFieldErrors({});
      setSubmitting(false);
      setRetryStatus(null);
      setSystemError(null);
      if (!options?.keepConfirmed) {
        setConfirmedTicket(null);
      }
      setDuplicateCandidate(null);
      setShowCancelConfirm(false);
      setSubmissionId(generateId('sub'));
    },
    [clearPendingDebounce, defaultName, orderLookupService]
  );

  // Remove obsolete ticket draft key on mount without touching auth sessions or reply drafts
  useEffect(() => {
    clearTicketDraft();
  }, []);

  // Reset form cleanly whenever the signed-in account changes (prevents cross-user leakage)
  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (prevUserIdRef.current !== nextUserId) {
      prevUserIdRef.current = nextUserId;
      clearTicketDraft();
      resetForm({ initialCategory: '', nextName: defaultName });
    }
  }, [defaultName, resetForm, user?.id]);

  // Reset form when navigating to /tickets/new again (including clicking Raise Ticket nav link
  // or using browser back/forward history while mounted)
  useEffect(() => {
    if (prevLocationKeyRef.current !== location.key) {
      prevLocationKeyRef.current = location.key;
      resetForm({ initialCategory: validInitialCategory });
    }
  }, [location.key, resetForm, validInitialCategory]);

  // Cleanup pending debounce timer and in-flight lookup on unmount
  useEffect(() => {
    return () => {
      clearPendingDebounce();
      orderLookupService.cancelActive();
      suggestionSeqRef.current += 1;
      formSessionRef.current += 1;
    };
  }, [clearPendingDebounce, orderLookupService]);

  // Populate Full Name from authenticated profile once resolved (unless edited by customer)
  useEffect(() => {
    if (!nameDirtyRef.current && defaultName && customerName !== defaultName) {
      setCustomerName(defaultName);
    }
  }, [customerName, defaultName]);

  const applyLookupOutcome = useCallback(
    (normalizedRequested: string, outcome: OrderLookupOutcome) => {
      // Guard against late responses if user changed the input in the meantime
      if (normalizeOrderId(currentOrderIdRef.current) !== normalizedRequested) {
        return;
      }

      if (outcome.status === 'aborted') {
        return;
      }

      activeLookupOrderIdRef.current = null;

      if (outcome.status === 'valid') {
        lastValidatedOrderIdRef.current = normalizedRequested;
        setMatchedOrder(outcome.order);
        setOrderLookupStatus('valid');
        setOrderLookupMessage(null);
        setFieldErrors((prev) => {
          if (!prev.orderId) return prev;
          const next = { ...prev };
          delete next.orderId;
          return next;
        });
        return;
      }

      if (outcome.status === 'invalid') {
        lastValidatedOrderIdRef.current = normalizedRequested;
        setMatchedOrder(null);
        setOrderLookupStatus('invalid');
        setOrderLookupMessage(outcome.message);
        return;
      }

      // Network failure must be distinguishable from invalid/missing orders
      // and must allow retry without caching as invalid.
      lastValidatedOrderIdRef.current = null;
      setMatchedOrder(null);
      setOrderLookupStatus('network_error');
      setOrderLookupMessage(outcome.message);
    },
    []
  );

  const runOrderLookup = useCallback(
    async (rawOrderId: string, options?: { skipCache?: boolean }) => {
      const normalized = normalizeOrderId(rawOrderId);
      if (!isValidOrderIdFormat(normalized)) return;

      // Instant in-memory cache hit when not explicitly bypassing cache
      if (!options?.skipCache) {
        const cached = orderLookupService.getCached(user?.id, normalized);
        if (cached) {
          orderLookupService.cancelActive();
          activeLookupOrderIdRef.current = null;
          lastValidatedOrderIdRef.current = normalized;
          setMatchedOrder(cached);
          setOrderLookupStatus('valid');
          setOrderLookupMessage(null);
          setFieldErrors((prev) => {
            if (!prev.orderId) return prev;
            const next = { ...prev };
            delete next.orderId;
            return next;
          });
          return;
        }
      }

      activeLookupOrderIdRef.current = normalized;
      setOrderLookupStatus('loading');
      setOrderLookupMessage(null);

      const outcome = await orderLookupService.lookup(user?.id, normalized, {
        skipCache: options?.skipCache,
      });
      applyLookupOutcome(normalized, outcome);
    },
    [applyLookupOutcome, orderLookupService, user?.id]
  );

  // Debounced async Order ID validation (500 ms inactivity after complete format)
  useEffect(() => {
    clearPendingDebounce();

    const trimmed = orderId.trim();
    if (isNotApplicableOrderId(trimmed)) {
      orderLookupService.cancelActive();
      activeLookupOrderIdRef.current = null;
      lastValidatedOrderIdRef.current = null;
      setMatchedOrder(null);
      setOrderLookupStatus('idle');
      setOrderLookupMessage(null);
      return;
    }

    const normalized = normalizeOrderId(trimmed);

    // Local format check before any database call
    if (!isValidOrderIdFormat(normalized)) {
      orderLookupService.cancelActive();
      activeLookupOrderIdRef.current = null;
      lastValidatedOrderIdRef.current = null;
      setMatchedOrder(null);
      setOrderLookupStatus('incomplete');
      setOrderLookupMessage(null);
      return;
    }

    // Already validated this exact normalized Order ID — avoid redundant lookups
    if (
      lastValidatedOrderIdRef.current === normalized &&
      (orderLookupStatus === 'valid' || orderLookupStatus === 'invalid')
    ) {
      return;
    }

    // Check short-lived user-scoped in-memory cache immediately (no spinner)
    const cached = orderLookupService.getCached(user?.id, normalized);
    if (cached) {
      orderLookupService.cancelActive();
      activeLookupOrderIdRef.current = null;
      lastValidatedOrderIdRef.current = normalized;
      setMatchedOrder(cached);
      setOrderLookupStatus('valid');
      setOrderLookupMessage(null);
      setFieldErrors((prev) => {
        if (!prev.orderId) return prev;
        const next = { ...prev };
        delete next.orderId;
        return next;
      });
      return;
    }

    // Debounce remote lookup by 500 ms
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void runOrderLookup(normalized);
    }, ORDER_LOOKUP_DEBOUNCE_MS);

    return () => {
      clearPendingDebounce();
    };
    // Intentionally exclude orderLookupStatus so state transitions inside lookup
    // do not reschedule the debounce timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearPendingDebounce, orderId, orderLookupService, runOrderLookup, user?.id]);

  // Trigger AI category classification ONLY on description blur or explicit "Suggest again"
  // (never on every keystroke) to avoid unnecessary Gemini calls and keep typing responsive.
  const runCategorySuggestion = useCallback(
    (options?: { forceRefresh?: boolean; showEmptyFeedback?: boolean }) => {
      const trimmedSubject = subject.trim();
      const trimmedDescription = description.trim();
      const combinedLength = trimmedSubject.length + trimmedDescription.length;
      const inputKey = `${trimmedSubject}\n---\n${trimmedDescription}`;

      if (combinedLength < 5) {
        if (options?.showEmptyFeedback) {
          setCategory('');
          setIsSuggestedCategory(false);
          setSuggestionFeedback(
            'Add a few more details to get a suggestion, or choose a category manually.'
          );
        }
        return;
      }

      if (!options?.forceRefresh && lastSuggestedKeyRef.current === inputKey) {
        return;
      }

      const seq = ++suggestionSeqRef.current;
      const requestSession = formSessionRef.current;
      lastSuggestedKeyRef.current = inputKey;
      setSuggestionLoading(true);
      setSuggestionFeedback(null);

      void categorySuggester
        .suggest({
          subject: trimmedSubject,
          description: trimmedDescription,
          forceRefresh: Boolean(options?.forceRefresh),
        })
        .then((result) => {
          if (seq !== suggestionSeqRef.current || requestSession !== formSessionRef.current) {
            return;
          }

          if (result.category) {
            setCategory(result.category);
            setIsSuggestedCategory(true);
            setSuggestionSource(result.source);
            setSuggestionFeedback(null);
            setFieldErrors((prev) => {
              if (!prev.category) return prev;
              const next = { ...prev };
              delete next.category;
              return next;
            });
          } else if (options?.showEmptyFeedback) {
            setCategory('');
            setIsSuggestedCategory(false);
            setSuggestionFeedback(
              result.ambiguous
                ? 'Your description matches more than one category. Please select the best fit.'
                : 'Add a few more details to get a suggestion, or choose a category manually.'
            );
          }
        })
        .catch(() => {
          // Never block ticket creation or wipe user input if AI suggestions fail
          if (seq !== suggestionSeqRef.current || requestSession !== formSessionRef.current) {
            return;
          }
          lastSuggestedKeyRef.current = null;
          setSuggestionFeedback(
            options?.showEmptyFeedback
              ? 'Suggestions are temporarily unavailable. Please choose a category manually.'
              : null
          );
        })
        .finally(() => {
          if (seq === suggestionSeqRef.current && requestSession === formSessionRef.current) {
            setSuggestionLoading(false);
          }
        });
    },
    [categorySuggester, description, subject]
  );

  const handleDescriptionBlur = () => {
    if (categoryOverridden) return;
    runCategorySuggestion({ forceRefresh: false, showEmptyFeedback: false });
  };

  // Revalidate conditional Order ID requirement without discarding input when category changes
  useEffect(() => {
    if (!category) return;
    if (!isOrderRequiredCategory(category)) {
      setFieldErrors((prev) => {
        if (!prev.orderId || !prev.orderId.toLowerCase().includes('required')) {
          return prev;
        }
        const next = { ...prev };
        delete next.orderId;
        return next;
      });
    }
  }, [category]);

  const handleOrderIdChange = (nextRaw: string) => {
    setOrderId(nextRaw);
    setSystemError(null);

    const nextNormalized = normalizeOrderId(nextRaw);
    if (nextNormalized !== lastValidatedOrderIdRef.current) {
      setMatchedOrder(null);
      setOrderLookupMessage(null);
      lastValidatedOrderIdRef.current = null;
      if (isNotApplicableOrderId(nextRaw)) {
        setOrderLookupStatus('idle');
      } else if (!isValidOrderIdFormat(nextNormalized)) {
        setOrderLookupStatus('incomplete');
      } else {
        setOrderLookupStatus('idle');
      }
    }

    setFieldErrors((prev) => {
      if (!prev.orderId) return prev;
      const next = { ...prev };
      delete next.orderId;
      return next;
    });
  };

  const handleOrderIdBlur = () => {
    const trimmed = orderId.trim();
    if (isNotApplicableOrderId(trimmed)) {
      setOrderLookupMessage(null);
      return;
    }

    const normalized = normalizeOrderId(trimmed);
    if (normalized !== orderId) {
      setOrderId(normalized);
    }

    // Show format error on blur without making a database call
    if (!isValidOrderIdFormat(normalized)) {
      clearPendingDebounce();
      orderLookupService.cancelActive();
      setMatchedOrder(null);
      setOrderLookupStatus('incomplete');
      setOrderLookupMessage(ORDER_FORMAT_ERROR_MESSAGE);
      return;
    }

    // Deduplicate blur against pending debounce, in-flight request, or completed check
    const hadPendingDebounce = debounceTimerRef.current !== null;
    if (hadPendingDebounce) {
      clearPendingDebounce();
    }

    if (
      activeLookupOrderIdRef.current === normalized &&
      orderLookupStatus === 'loading'
    ) {
      return;
    }

    if (
      !hadPendingDebounce &&
      lastValidatedOrderIdRef.current === normalized &&
      (orderLookupStatus === 'valid' || orderLookupStatus === 'invalid')
    ) {
      return;
    }

    void runOrderLookup(normalized);
  };

  const handleRetryOrderLookup = () => {
    const normalized = normalizeOrderId(orderId);
    if (!isValidOrderIdFormat(normalized)) return;
    clearPendingDebounce();
    void runOrderLookup(normalized, { skipCache: true });
  };

  const handleCategoryChange = (
    nextCategory: TicketCategory | '',
    _source: 'manual' | 'clear'
  ) => {
    setCategory(nextCategory);
    setCategoryOverridden(true);
    setIsSuggestedCategory(false);
    setSuggestionFeedback(null);
    setSystemError(null);
    if (nextCategory) {
      setFieldErrors((prev) => {
        if (!prev.category) return prev;
        const next = { ...prev };
        delete next.category;
        return next;
      });
    }
  };

  const handleSuggestAgain = () => {
    setCategoryOverridden(false);
    runCategorySuggestion({ forceRefresh: true, showEmptyFeedback: true });
  };

  const orderRequired = isOrderRequiredCategory(category);
  const refundRelevant = Boolean(category && REFUND_RELEVANT_CATEGORIES.has(category));

  const matchedSnapshot = useMemo(
    () => (matchedOrder ? buildOrderSnapshot(matchedOrder) : null),
    [matchedOrder]
  );

  const hasOrderInput = !isNotApplicableOrderId(orderId);
  const orderCheckInProgress = orderLookupStatus === 'loading' && (orderRequired || hasOrderInput);

  const focusFirstError = (errors: Record<string, string>) => {
    // Focus follows the exact top-to-bottom visual field order of the two-column grid
    const order: Array<[string, HTMLElement | null]> = [
      ['customerName', nameRef.current],
      ['category', categoryRef.current],
      ['orderId', orderIdRef.current],
      ['subject', subjectRef.current],
      ['description', descriptionRef.current],
    ];
    for (const [key, el] of order) {
      if (errors[key] && el) {
        el.focus();
        break;
      }
    }
  };

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      pushToast({ tone: 'success', title: `${label} copied` });
    } catch {
      pushToast({
        tone: 'error',
        title: 'Copy failed',
        description: `Select and copy the ${label.toLowerCase()} manually.`,
      });
    }
  };

  const performSubmit = async (allowNearDuplicate = false) => {
    if (submittingRef.current) return;
    setSystemError(null);

    const errors: Record<string, string> = {};
    const trimmedName = customerName.trim();
    const normalizedEmail = defaultEmail.trim().toLowerCase();
    const trimmedSubject = subject.trim();
    const trimmedDescription = description.trim();
    const trimmedOrderId = orderId.trim();

    if (
      !trimmedName ||
      trimmedName.length < FIELD_LIMITS.customerNameMin ||
      trimmedName.length > FIELD_LIMITS.customerNameMax
    ) {
      errors.customerName = `Enter your full name (${FIELD_LIMITS.customerNameMin}–${FIELD_LIMITS.customerNameMax} characters).`;
    }

    if (!normalizedEmail || !EMAIL_PATTERN.test(normalizedEmail)) {
      errors.customerEmail = 'Your signed-in account email could not be verified.';
    }

    if (
      !trimmedSubject ||
      trimmedSubject.length < FIELD_LIMITS.subjectMin ||
      trimmedSubject.length > FIELD_LIMITS.subjectMax
    ) {
      errors.subject = `Subject must be between ${FIELD_LIMITS.subjectMin} and ${FIELD_LIMITS.subjectMax} characters.`;
    }

    if (
      !trimmedDescription ||
      trimmedDescription.length < FIELD_LIMITS.descriptionMin ||
      trimmedDescription.length > FIELD_LIMITS.descriptionMax
    ) {
      errors.description = `Describe your issue in ${FIELD_LIMITS.descriptionMin} to ${FIELD_LIMITS.descriptionMax} characters.`;
    }

    if (!category || !ALL_TICKET_CATEGORIES.includes(category)) {
      errors.category = 'Please select a ticket category.';
    }

    // Order ID validation respecting required vs optional categories and lookup state
    let resolvedOrderId = NOT_APPLICABLE_ORDER_ID;
    if (category && isOrderRequiredCategory(category)) {
      if (isNotApplicableOrderId(trimmedOrderId)) {
        errors.orderId = `Order ID is required for ${category} tickets.`;
      } else {
        const normalized = normalizeOrderId(trimmedOrderId);
        if (!isValidOrderIdFormat(normalized)) {
          errors.orderId = ORDER_FORMAT_ERROR_MESSAGE;
        } else if (orderLookupStatus === 'loading') {
          errors.orderId = 'Please wait while we verify your Order ID.';
        } else if (orderLookupStatus === 'network_error') {
          errors.orderId = 'Unable to verify your order. Please retry before submitting.';
        } else if (orderLookupStatus === 'invalid') {
          errors.orderId = ORDER_INVALID_MESSAGE;
        } else if (!matchedOrder || normalizeOrderId(matchedOrder.orderId) !== normalized) {
          errors.orderId = 'Please verify your Order ID before submitting.';
        } else {
          resolvedOrderId = matchedOrder.orderId;
        }
      }
    } else if (!isNotApplicableOrderId(trimmedOrderId)) {
      const normalized = normalizeOrderId(trimmedOrderId);
      if (!isValidOrderIdFormat(normalized)) {
        errors.orderId = ORDER_FORMAT_ERROR_MESSAGE;
      } else if (orderLookupStatus === 'loading') {
        errors.orderId = 'Please wait while we verify your Order ID.';
      } else if (orderLookupStatus === 'network_error') {
        errors.orderId = 'Unable to verify your order. Please retry before submitting.';
      } else if (orderLookupStatus === 'invalid') {
        errors.orderId = ORDER_INVALID_MESSAGE;
      } else if (!matchedOrder || normalizeOrderId(matchedOrder.orderId) !== normalized) {
        errors.orderId = 'Please verify your Order ID before submitting, or leave it blank.';
      } else {
        resolvedOrderId = matchedOrder.orderId;
      }
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstError(errors);
      return;
    }

    setFieldErrors({});
    submittingRef.current = true;
    setSubmitting(true);
    setRetryStatus(null);
    const requestSession = formSessionRef.current;

    try {
      const result = await createTicket(
        {
          submissionId,
          customerName: trimmedName,
          customerEmail: normalizedEmail,
          category: category as TicketCategory,
          orderId: resolvedOrderId,
          subject: trimmedSubject,
          description: trimmedDescription,
          allowNearDuplicate,
        },
        (attempt, maxRetries, delayMs) => {
          if (requestSession !== formSessionRef.current) return;
          setRetryStatus(
            `Connection interrupted. Retrying (${attempt} of ${maxRetries}) in ${Math.round(delayMs / 1000)}s...`
          );
        }
      );

      // Ignore stale responses if the form was reset or user switched accounts mid-request
      if (requestSession !== formSessionRef.current) {
        return;
      }

      setRetryStatus(null);

      if (result.ok) {
        const savedTicket = result.data.ticket;
        const accessToken = accessTokenRef.current;
        clearTicketDraft();
        resetForm({ initialCategory: '', keepConfirmed: true });
        setConfirmedTicket(savedTicket);
        pushToast({
          tone: 'success',
          title: result.data.duplicate ? 'Ticket already received' : 'Ticket submitted',
          description: `Ticket ID ${savedTicket.id} has been saved.`,
        });
        // Non-blocking server-side persistence of AI classification (never blocks submission)
        void attachClassificationToTicket({
          ticketId: savedTicket.id,
          originalCategory: savedTicket.category,
          subject: savedTicket.subject,
          description: savedTicket.description,
          accessToken,
        });
        return;
      }

      if (result.error.code === 'DUPLICATE_SUBMISSION' && result.error.conflictTicket) {
        setDuplicateCandidate(result.error.conflictTicket);
        return;
      }

      // Route field-level validation issues strictly inline beside the fields
      if (result.error.code === 'INVALID_ORDER_ID') {
        const inlineErrors = { orderId: ORDER_INVALID_MESSAGE };
        setMatchedOrder(null);
        setOrderLookupStatus('invalid');
        setOrderLookupMessage(ORDER_INVALID_MESSAGE);
        setFieldErrors(inlineErrors);
        focusFirstError(inlineErrors);
        return;
      }

      if (result.error.code === 'VALIDATION_ERROR' && result.error.fieldErrors) {
        setFieldErrors(result.error.fieldErrors);
        focusFirstError(result.error.fieldErrors);
        return;
      }

      if (result.error.fieldErrors && Object.keys(result.error.fieldErrors).length > 0) {
        setFieldErrors(result.error.fieldErrors);
        focusFirstError(result.error.fieldErrors);
        if (!SYSTEM_ERROR_CODES.has(result.error.code)) {
          return;
        }
      }

      // Reserve form-level banner strictly for genuine system/connection failures
      setSystemError({
        code: result.error.code,
        message:
          result.error.code === 'UNAUTHENTICATED'
            ? 'Your session has expired. Please sign in again to submit your ticket.'
            : result.error.code === 'PERMISSION_DENIED'
              ? "You don't have permission to complete this request."
              : 'We could not submit your ticket right now. Please try again in a moment.',
        retryable: result.error.retryable,
      });
    } finally {
      if (requestSession === formSessionRef.current) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void performSubmit(false);
  };

  const handleCancelClick = () => {
    const hasUnsaved = Boolean(
      subject.trim() ||
        description.trim() ||
        category ||
        (orderId.trim() && !isNotApplicableOrderId(orderId))
    );
    if (hasUnsaved) {
      setShowCancelConfirm(true);
    } else {
      resetForm({ initialCategory: '' });
      navigate('/');
    }
  };

  if (confirmedTicket) {
    return (
      <div className="mx-auto max-w-2xl px-4 pt-8 pb-14 sm:px-6 sm:pt-10">
        <div className="rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="h-7 w-7 shrink-0" aria-hidden="true" />
            <h1 className="scroll-mt-24 text-2xl font-bold text-[#0B1F3A]">
              Ticket Submitted
            </h1>
          </div>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            Your support request has been saved to your account with status{' '}
            <strong className="text-[#0B1F3A]">Open</strong>. Use your ticket ID below
            to track updates and reply anytime.
          </p>

          <div className="mt-6 rounded-xl border border-slate-200 bg-[#F4F6F9] p-5">
            <p className="text-xs font-medium text-slate-500">Ticket ID</p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-2xl font-bold text-[#0B1F3A] tabular-nums">
                {confirmedTicket.id}
              </span>
              <button
                type="button"
                onClick={() => void copyText(confirmedTicket.id, 'Ticket ID')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span>Copy Ticket ID</span>
              </button>
            </div>
            <div className="mt-4 grid gap-2 border-t border-slate-200 pt-4 text-sm sm:grid-cols-2">
              <div>
                <span className="text-slate-500">Category:</span>{' '}
                <span className="font-medium text-[#0B1F3A]">
                  {confirmedTicket.category}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Order Reference:</span>{' '}
                <span className="font-mono font-medium text-[#0B1F3A]">
                  {confirmedTicket.orderId}
                </span>
              </div>
              {confirmedTicket.refundStatus && (
                <div>
                  <span className="text-slate-500">Refund Status:</span>{' '}
                  <span className="font-medium text-[#0B1F3A]">
                    {confirmedTicket.refundStatus}
                  </span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Status:</span>{' '}
                <span className="font-medium text-amber-700">
                  {confirmedTicket.status}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              to={`/tickets/${encodeURIComponent(confirmedTicket.id)}`}
              className="rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              View Ticket
            </Link>
            <Link
              to="/my-tickets"
              className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50"
            >
              My Tickets
            </Link>
            <button
              type="button"
              onClick={() => resetForm({ initialCategory: '' })}
              className="px-2 py-2 text-sm font-medium text-[#2563EB] hover:text-[#1D4ED8]"
            >
              Raise another ticket
            </button>
          </div>
        </div>
      </div>
    );
  }

  const orderIdInlineError =
    fieldErrors.orderId ||
    (orderLookupStatus === 'invalid' ||
    (orderLookupStatus === 'incomplete' && orderLookupMessage)
      ? orderLookupMessage
      : null);

  const canSuggestAgain =
    categoryOverridden && subject.trim().length + description.trim().length >= 5;

  const showRow5 = Boolean(
    orderLookupStatus === 'loading' || matchedSnapshot || refundRelevant
  );

  return (
    <div className="mx-auto max-w-4xl px-4 pt-6 pb-10 sm:px-6 sm:pt-8">
      <header className="mb-5">
        <h1 className="scroll-mt-24 text-2xl font-bold tracking-tight text-[#0B1F3A] sm:text-3xl">
          Raise a Support Ticket
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Submit your issue below. We&apos;ll suggest a category and verify your order
          automatically.
        </p>
      </header>

      {systemError && (
        <div
          role="alert"
          className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                aria-hidden="true"
              />
              <span>{systemError.message}</span>
            </div>
            {systemError.retryable && (
              <button
                type="button"
                onClick={() => void performSubmit(false)}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        </div>
      )}

      {retryStatus && (
        <div
          role="status"
          className="mb-5 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>{retryStatus}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        autoComplete="off"
        noValidate
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        {/* Row 1: Full Name (50%) | Email Address (50%) */}
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          <div>
            <div className="flex min-h-[20px] items-center justify-between gap-2">
              <label
                htmlFor="ticket-name"
                className="block text-sm font-medium leading-5 text-[#0B1F3A]"
              >
                Full Name <span className="text-red-600">*</span>
              </label>
            </div>
            <input
              ref={nameRef}
              id="ticket-name"
              type="text"
              autoComplete="off"
              maxLength={FIELD_LIMITS.customerNameMax}
              value={customerName}
              onChange={(e) => {
                nameDirtyRef.current = true;
                setCustomerName(e.target.value);
                if (fieldErrors.customerName) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.customerName;
                    return next;
                  });
                }
              }}
              aria-invalid={Boolean(fieldErrors.customerName)}
              aria-describedby={fieldErrors.customerName ? 'ticket-name-error' : undefined}
              placeholder="Your full name"
              className={`mt-1.5 w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm leading-5 text-[#0B1F3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                fieldErrors.customerName
                  ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
                  : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/25'
              }`}
            />
            {fieldErrors.customerName && (
              <p
                id="ticket-name-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-red-600"
              >
                {fieldErrors.customerName}
              </p>
            )}
          </div>

          <div>
            <div className="flex min-h-[20px] items-center justify-between gap-2">
              <label
                htmlFor="ticket-email"
                className="block text-sm font-medium leading-5 text-[#0B1F3A]"
              >
                Email Address
              </label>
              <span className="text-xs text-slate-400">Read-only</span>
            </div>
            <input
              id="ticket-email"
              type="email"
              readOnly
              value={defaultEmail}
              aria-describedby={fieldErrors.customerEmail ? 'ticket-email-error' : undefined}
              className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm leading-5 text-slate-700 focus:outline-none"
            />
            {fieldErrors.customerEmail && (
              <p
                id="ticket-email-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-red-600"
              >
                {fieldErrors.customerEmail}
              </p>
            )}
          </div>
        </div>

        {/* Row 2: Ticket Category (50%) | Order ID (50%) */}
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          <div className="relative">
            <CategoryCombobox
              id="ticket-category"
              inputRef={categoryRef}
              value={category}
              isSuggested={isSuggestedCategory}
              suggestionSource={suggestionSource}
              isLoading={suggestionLoading}
              canSuggestAgain={canSuggestAgain}
              error={fieldErrors.category}
              errorId="ticket-category-error"
              onChange={handleCategoryChange}
              onSuggestAgain={handleSuggestAgain}
            />
            {fieldErrors.category ? (
              <p
                id="ticket-category-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-red-600"
              >
                {fieldErrors.category}
              </p>
            ) : suggestionFeedback ? (
              <p className="mt-1.5 text-xs text-slate-600" aria-live="polite">
                {suggestionFeedback}
              </p>
            ) : null}
          </div>

          <div>
            <div className="flex min-h-[20px] items-center justify-between gap-2">
              <label
                htmlFor="ticket-order-id"
                className="block text-sm font-medium leading-5 text-[#0B1F3A]"
              >
                Order ID{' '}
                {orderRequired ? (
                  <span className="text-red-600">*</span>
                ) : (
                  <span className="font-normal text-slate-500">(Optional)</span>
                )}
              </label>
            </div>
            <div className="relative mt-1.5">
              <input
                ref={orderIdRef}
                id="ticket-order-id"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={orderId}
                onChange={(e) => handleOrderIdChange(e.target.value)}
                onBlur={handleOrderIdBlur}
                aria-invalid={Boolean(orderIdInlineError)}
                aria-describedby="ticket-order-id-feedback"
                placeholder={
                  orderRequired ? 'e.g. ORD-10001' : 'Optional (leave blank if N/A)'
                }
                className={`w-full rounded-lg border bg-white px-3.5 py-2.5 pr-10 font-mono text-sm leading-5 text-[#0B1F3A] placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  orderIdInlineError
                    ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
                    : orderLookupStatus === 'valid'
                      ? 'border-emerald-400 focus:border-emerald-500 focus:ring-emerald-200/60'
                      : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/25'
                }`}
              />
              {orderLookupStatus === 'loading' && (
                <Loader2
                  aria-label="Verifying order"
                  className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#2563EB]"
                />
              )}
              {orderLookupStatus === 'valid' && (
                <CheckCircle2
                  aria-hidden="true"
                  className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-600"
                />
              )}
            </div>

            <div id="ticket-order-id-feedback" className="empty:hidden mt-1.5">
              {orderLookupStatus === 'loading' ? (
                <p className="text-xs text-slate-500" aria-live="polite">
                  Verifying order in your account…
                </p>
              ) : orderLookupStatus === 'valid' && matchedOrder ? (
                <p
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700"
                  aria-live="polite"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Order verified</span>
                </p>
              ) : orderLookupStatus === 'network_error' ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-2 text-xs font-medium text-amber-800"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{orderLookupMessage}</span>
                  <button
                    type="button"
                    onClick={handleRetryOrderLookup}
                    className="inline-flex items-center gap-1 rounded font-semibold text-[#2563EB] underline hover:text-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : orderIdInlineError ? (
                <p
                  role="alert"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{orderIdInlineError}</span>
                </p>
              ) : orderLookupStatus === 'incomplete' ? (
                <p className="text-xs text-slate-500">Format: ORD-10001</p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Row 3: Subject (full width) */}
        <div>
          <div className="flex min-h-[20px] items-center justify-between gap-2">
            <label
              htmlFor="ticket-subject"
              className="block text-sm font-medium leading-5 text-[#0B1F3A]"
            >
              Subject <span className="text-red-600">*</span>
            </label>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {subject.length}/{FIELD_LIMITS.subjectMax}
            </span>
          </div>
          <input
            ref={subjectRef}
            id="ticket-subject"
            type="text"
            autoComplete="off"
            maxLength={FIELD_LIMITS.subjectMax}
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              if (fieldErrors.subject) {
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.subject;
                  return next;
                });
              }
            }}
            aria-invalid={Boolean(fieldErrors.subject)}
            aria-describedby={fieldErrors.subject ? 'ticket-subject-error' : undefined}
            placeholder="Brief summary of your issue"
            className={`mt-1.5 w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm leading-5 text-[#0B1F3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
              fieldErrors.subject
                ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
                : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/25'
            }`}
          />
          {fieldErrors.subject && (
            <p
              id="ticket-subject-error"
              role="alert"
              className="mt-1.5 text-xs font-medium text-red-600"
            >
              {fieldErrors.subject}
            </p>
          )}
        </div>

        {/* Row 4: Issue Description (full width) */}
        <div>
          <div className="flex min-h-[20px] items-center justify-between gap-2">
            <label
              htmlFor="ticket-description"
              className="block text-sm font-medium leading-5 text-[#0B1F3A]"
            >
              Issue Description <span className="text-red-600">*</span>
            </label>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {description.length}/{FIELD_LIMITS.descriptionMax}
            </span>
          </div>
          <textarea
            ref={descriptionRef}
            id="ticket-description"
            rows={4}
            autoComplete="off"
            maxLength={FIELD_LIMITS.descriptionMax}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              if (fieldErrors.description) {
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.description;
                  return next;
                });
              }
            }}
            onBlur={handleDescriptionBlur}
            aria-invalid={Boolean(fieldErrors.description)}
            aria-describedby={
              fieldErrors.description ? 'ticket-description-error' : undefined
            }
            placeholder="Share what happened, any dates or amounts, and what outcome you'd like."
            className={`mt-1.5 w-full resize-y rounded-lg border bg-white px-3.5 py-2.5 text-sm leading-6 text-[#0B1F3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
              fieldErrors.description
                ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
                : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/25'
            }`}
          />
          {fieldErrors.description && (
            <p
              id="ticket-description-error"
              role="alert"
              className="mt-1.5 text-xs font-medium text-red-600"
            >
              {fieldErrors.description}
            </p>
          )}
        </div>

        {/* Row 5: Conditional Order & Refund Information (full width) */}
        {showRow5 && (
          <div className="space-y-4">
            {(orderLookupStatus === 'loading' || matchedSnapshot) && (
              <section aria-labelledby="order-details-heading">
                <h2 id="order-details-heading" className="sr-only">
                  Order Details
                </h2>
                {orderLookupStatus === 'loading' ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="space-y-2">
                      <div className="h-4 w-2/3 animate-pulse rounded bg-slate-200/80" />
                      <div className="h-4 w-1/2 animate-pulse rounded bg-slate-200/80" />
                    </div>
                  </div>
                ) : matchedSnapshot ? (
                  <OrderSummaryPanel
                    orderId={matchedSnapshot.orderId}
                    orderDetails={matchedSnapshot}
                    showRefund={false}
                  />
                ) : null}
              </section>
            )}

            {refundRelevant && (
              <section aria-labelledby="refund-status-heading">
                <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-4">
                    <h2
                      id="refund-status-heading"
                      className="text-sm font-semibold text-[#0B1F3A]"
                    >
                      Refund Status
                    </h2>
                    {matchedSnapshot && (
                      <RefundStatusLabel status={matchedSnapshot.refund?.status ?? null} />
                    )}
                  </div>
                  {matchedSnapshot ? (
                    matchedSnapshot.refund ? (
                      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-3">
                          <dt>Refund ID</dt>
                          <dd className="font-mono text-[#0B1F3A]">
                            {matchedSnapshot.refund.id}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt>Amount</dt>
                          <dd className="font-mono font-medium text-[#0B1F3A] tabular-nums">
                            {formatCurrency(
                              matchedSnapshot.refund.amount,
                              matchedSnapshot.currency
                            )}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt>Method</dt>
                          <dd className="text-[#0B1F3A]">
                            {matchedSnapshot.refund.method}
                          </dd>
                        </div>
                        {matchedSnapshot.refund.expectedBy && (
                          <div className="flex items-center justify-between gap-3">
                            <dt>Expected By</dt>
                            <dd className="text-[#0B1F3A] tabular-nums">
                              {formatShortDate(matchedSnapshot.refund.expectedBy)}
                            </dd>
                          </div>
                        )}
                        <div className="flex items-start justify-between gap-3 sm:col-span-2">
                          <dt className="shrink-0">Reason</dt>
                          <dd className="text-right text-[#0B1F3A]">
                            {matchedSnapshot.refund.reason}
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">
                        No refund record is currently attached to this order.
                      </p>
                    )
                  ) : (
                    <p className="mt-1.5 text-sm text-slate-600">
                      Verify your Order ID above to view refund status for this order.
                    </p>
                  )}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Row 6: Right-aligned actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={handleCancelClick}
            className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-[#0B1F3A] hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || orderCheckInProgress}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            <span>{submitting ? 'Submitting…' : 'Submit Ticket'}</span>
          </button>
        </div>
      </form>

      {/* Near-duplicate confirmation dialog */}
      <ConfirmDialog
        open={Boolean(duplicateCandidate)}
        title="Similar ticket just submitted"
        description={`A ticket (${duplicateCandidate?.id ?? ''}) with the same category and subject was created moments ago. Do you still want to submit a new separate ticket?`}
        confirmLabel="Submit Anyway"
        cancelLabel="View Existing"
        onConfirm={() => {
          setDuplicateCandidate(null);
          void performSubmit(true);
        }}
        onCancel={() => {
          const id = duplicateCandidate?.id;
          setDuplicateCandidate(null);
          if (id) navigate(`/tickets/${encodeURIComponent(id)}`);
        }}
      />

      <ConfirmDialog
        open={showCancelConfirm}
        title="Leave ticket form?"
        description="Your entered details will be cleared when you leave this page."
        confirmLabel="Leave Form"
        cancelLabel="Keep Editing"
        onConfirm={() => {
          resetForm({ initialCategory: '' });
          navigate('/');
        }}
        onCancel={() => setShowCancelConfirm(false)}
      />
    </div>
  );
}
