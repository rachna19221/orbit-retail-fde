import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Check, ChevronDown, Loader2, RotateCcw, Search, X } from 'lucide-react';
import { ALL_TICKET_CATEGORIES, CATEGORY_META } from '../../config/constants';
import type { TicketCategory } from '../../types/models';

interface CategoryComboboxProps {
  id: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  value: TicketCategory | '';
  isSuggested: boolean;
  suggestionSource?: 'keyword-fallback' | 'server-ai';
  isLoading?: boolean;
  canSuggestAgain: boolean;
  error?: string;
  errorId?: string;
  onChange: (category: TicketCategory | '', source: 'manual' | 'clear') => void;
  onSuggestAgain: () => void;
}

export function CategoryCombobox({
  id,
  inputRef,
  value,
  isSuggested,
  suggestionSource = 'keyword-fallback',
  isLoading = false,
  canSuggestAgain,
  error,
  errorId,
  onChange,
  onSuggestAgain,
}: CategoryComboboxProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const internalInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = inputRef ?? internalInputRef;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_TICKET_CATEGORIES;
    return ALL_TICKET_CATEGORIES.filter((cat) => {
      const desc = CATEGORY_META[cat].shortDescription.toLowerCase();
      return cat.toLowerCase().includes(q) || desc.includes(q);
    });
  }, [query]);

  // Keep active index bounded whenever filter results change
  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  const selectCategory = (cat: TicketCategory) => {
    onChange(cat, 'manual');
    setQuery('');
    setOpen(false);
  };

  const handleClear = () => {
    onChange('', 'clear');
    setQuery('');
    setOpen(true);
    resolvedInputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) =>
        filteredCategories.length === 0 ? 0 : (prev + 1) % filteredCategories.length
      );
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) =>
        filteredCategories.length === 0
          ? 0
          : (prev - 1 + filteredCategories.length) % filteredCategories.length
      );
      return;
    }

    if (event.key === 'Home' && open && filteredCategories.length > 0) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }

    if (event.key === 'End' && open && filteredCategories.length > 0) {
      event.preventDefault();
      setActiveIndex(filteredCategories.length - 1);
      return;
    }

    if (event.key === 'Enter' && open) {
      event.preventDefault();
      const chosen = filteredCategories[activeIndex];
      if (chosen) {
        selectCategory(chosen);
      }
      return;
    }

    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      setQuery('');
      return;
    }

    if (event.key === 'Tab' && open) {
      setOpen(false);
      setQuery('');
    }
  };

  const displayValue = open ? query : value;
  const activeOptionId =
    open && filteredCategories[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div ref={containerRef} className="relative">
      <div className="flex min-h-[20px] flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label htmlFor={id} className="block text-sm font-medium leading-5 text-[#0B1F3A]">
            Ticket Category <span className="text-red-600">*</span>
          </label>
          {isLoading ? (
            <span
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500"
              aria-live="polite"
            >
              <Loader2 className="h-3 w-3 animate-spin text-[#2563EB]" aria-hidden="true" />
              <span>Analyzing…</span>
            </span>
          ) : (
            isSuggested &&
            value && (
              <span className="text-xs font-medium text-[#2563EB]">
                {suggestionSource === 'server-ai' ? 'AI Suggested' : 'Suggested'}
              </span>
            )
          )}
        </div>
        {canSuggestAgain && (
          <button
            type="button"
            disabled={isLoading}
            onClick={onSuggestAgain}
            className="inline-flex items-center gap-1 rounded text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Suggest again</span>
          </button>
        )}
      </div>

      <div className="relative mt-1.5">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
        <input
          ref={resolvedInputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          aria-invalid={Boolean(error)}
          aria-describedby={error && errorId ? errorId : undefined}
          value={displayValue}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          placeholder={value ? value : 'Search or select a category'}
          className={`w-full rounded-lg border bg-white py-2.5 pl-9 pr-16 text-sm leading-5 text-[#0B1F3A] placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
            error
              ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
              : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/25'
          }`}
        />

        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear selected category"
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-[#2563EB]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={open ? 'Close category menu' : 'Open category menu'}
            onClick={() => {
              if (open) {
                setOpen(false);
                setQuery('');
              } else {
                setOpen(true);
                setQuery('');
                resolvedInputRef.current?.focus();
              }
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {open && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Ticket categories"
          className="absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {filteredCategories.length === 0 ? (
            <li className="px-3.5 py-3 text-sm text-slate-500">
              No matching categories found.
            </li>
          ) : (
            filteredCategories.map((cat, idx) => {
              const isSelected = value === cat;
              const isActive = idx === activeIndex;
              return (
                <li
                  key={cat}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    // Prevent input blur before selection runs
                    e.preventDefault();
                    selectCategory(cat);
                  }}
                  className={`flex cursor-pointer items-start justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors ${
                    isActive ? 'bg-blue-50 text-[#0B1F3A]' : 'text-[#0B1F3A]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-medium">{cat}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {CATEGORY_META[cat].shortDescription}
                    </div>
                  </div>
                  {isSelected && (
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
