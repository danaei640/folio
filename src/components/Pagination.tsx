import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { t, toPersianDigits } from '../lib/i18n';

type ItemKeyGetter<T> = (item: T, index: number) => string | number;

function defaultItemKey<T>(item: T, index: number): string | number {
  if (item && typeof item === 'object') {
    const record = item as Record<string, unknown>;
    const candidate = record.id ?? record.name ?? record.key ?? record.slug;
    if (typeof candidate === 'string' || typeof candidate === 'number') return candidate;
  }
  return index;
}

function buildSignature<T>(items: T[], getItemKey?: ItemKeyGetter<T>): string {
  if (items.length === 0) return '0';
  const keyOf = getItemKey ?? defaultItemKey<T>;
  let head: string | number = 0;
  let tail: string | number = 0;
  try {
    head = keyOf(items[0], 0);
    tail = keyOf(items[items.length - 1], items.length - 1);
  } catch {
    // ignore key extraction errors and fall back to a length-only signature
  }
  return `${items.length}:${head}:${tail}`;
}

export interface UsePaginationResult<T> {
  page: number;
  setPage: (page: number) => void;
  totalPages: number;
  totalItems: number;
  visibleItems: T[];
  rangeStart: number;
  rangeEnd: number;
  hasPrev: boolean;
  hasNext: boolean;
  goPrev: () => void;
  goNext: () => void;
}

/**
 * Clamps numbered pagination over an in-memory list. Resets to page 1 whenever
 * the list signature changes (new filter, search, sort, or data length change).
 */
export function usePagination<T>(
  items: T[],
  pageSize: number,
  options?: { resetSignature?: string; getItemKey?: ItemKeyGetter<T> }
): UsePaginationResult<T> {
  const safePageSize = Math.max(1, pageSize);
  const signature = options?.resetSignature ?? buildSignature(items, options?.getItemKey);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));

  const [paginationState, setPaginationState] = useState({ signature, page: 1 });

  let page = paginationState.page;
  if (paginationState.signature !== signature) {
    page = 1;
    setPaginationState({ signature, page: 1 });
  }

  useEffect(() => {
    if (page > totalPages) {
      setPaginationState((prev) => ({ ...prev, page: totalPages }));
    }
  }, [page, totalPages]);

  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (safePage - 1) * safePageSize;
  const visibleItems = useMemo(
    () => items.slice(startIndex, startIndex + safePageSize),
    [items, startIndex, safePageSize]
  );

  const setPage = (nextPage: number) => {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    setPaginationState({ signature, page: clamped });
  };

  return {
    page: safePage,
    setPage,
    totalPages,
    totalItems,
    visibleItems,
    rangeStart: totalItems === 0 ? 0 : startIndex + 1,
    rangeEnd: Math.min(startIndex + safePageSize, totalItems),
    hasPrev: safePage > 1,
    hasNext: safePage < totalPages,
    goPrev: () => setPage(safePage - 1),
    goNext: () => setPage(safePage + 1),
  };
}

export interface UseLoadMoreResult<T> {
  visibleItems: T[];
  hasMore: boolean;
  remaining: number;
  shownCount: number;
  loadMore: () => void;
  showAll: () => void;
}

/**
 * Progressive "load more" reveal over an in-memory list. Resets the visible
 * count whenever the list signature changes.
 */
export function useLoadMore<T>(
  items: T[],
  pageSize: number,
  options?: { resetSignature?: string; getItemKey?: ItemKeyGetter<T> }
): UseLoadMoreResult<T> {
  const safePageSize = Math.max(1, pageSize);
  const signature = options?.resetSignature ?? buildSignature(items, options?.getItemKey);

  const [loadState, setLoadState] = useState({ signature, visibleCount: safePageSize });

  let visibleCount = loadState.visibleCount;
  if (loadState.signature !== signature) {
    visibleCount = safePageSize;
    setLoadState({ signature, visibleCount: safePageSize });
  }

  const shownCount = Math.min(visibleCount, items.length);
  const visibleItems = useMemo(() => items.slice(0, shownCount), [items, shownCount]);

  return {
    visibleItems,
    hasMore: shownCount < items.length,
    remaining: Math.max(0, items.length - shownCount),
    shownCount,
    loadMore: () =>
      setLoadState({ signature, visibleCount: Math.min(shownCount + safePageSize, items.length) }),
    showAll: () => setLoadState({ signature, visibleCount: items.length }),
  };
}

function getPageNumbers(current: number, total: number): Array<number | 'ellipsis-start' | 'ellipsis-end'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | 'ellipsis-start' | 'ellipsis-end'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('ellipsis-start');
  for (let p = start; p <= end; p += 1) pages.push(p);
  if (end < total - 1) pages.push('ellipsis-end');
  pages.push(total);
  return pages;
}

export interface PaginationControlsProps {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  /** Optional range summary, e.g. "نمایش ۱ تا ۲۰ از ۴۵ مورد". */
  rangeStart?: number;
  rangeEnd?: number;
  totalItems?: number;
  showSummary?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  /** Scrolls this element into view whenever the page changes. */
  scrollTargetRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Numbered pagination controls with RTL-aware prev/next arrows and Persian digits.
 */
export const PaginationControls: React.FC<PaginationControlsProps> = ({
  page,
  totalPages,
  onChange,
  rangeStart,
  rangeEnd,
  totalItems,
  showSummary = false,
  className = '',
  size = 'md',
  scrollTargetRef,
}) => {
  if (totalPages <= 1) return null;

  const handleChange = (nextPage: number) => {
    onChange(nextPage);
    scrollTargetRef?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const pageNumbers = getPageNumbers(page, totalPages);
  const buttonSize = size === 'sm' ? 'min-h-[36px] min-w-[36px] px-2 text-[11px]' : 'min-h-[40px] min-w-[40px] px-2.5 text-xs';
  const navSize = size === 'sm' ? 'min-h-[36px] min-w-[36px]' : 'min-h-[40px] min-w-[40px]';

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 font-sans-ui ${className}`}
      role="navigation"
      aria-label={t('common.pagination')}
    >
      {showSummary && typeof totalItems === 'number' ? (
        <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
          {t('common.pagination_range', {
            start: rangeStart ?? 0,
            end: rangeEnd ?? 0,
            total: totalItems,
          })}
        </span>
      ) : (
        <span />
      )}

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => handleChange(page - 1)}
          disabled={page <= 1}
          aria-label={t('common.prev_page')}
          className={`${navSize} inline-flex items-center justify-center rounded-md border border-[#E2E8F0] dark:border-[#1E293B] bg-white dark:bg-[#111A2E] text-[#475569] dark:text-[#94A3B8] transition-colors hover:border-[#1E40AF] hover:text-[#1E40AF] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF]`}
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        {pageNumbers.map((pageNumber) =>
          typeof pageNumber === 'number' ? (
            <button
              key={pageNumber}
              type="button"
              onClick={() => handleChange(pageNumber)}
              aria-current={pageNumber === page ? 'page' : undefined}
              aria-label={t('common.pagination_page', { page: pageNumber })}
              className={`${buttonSize} inline-flex items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF] ${
                pageNumber === page
                  ? 'border-[#1E40AF] bg-[#1E40AF] text-white font-bold'
                  : 'border-[#E2E8F0] dark:border-[#1E293B] bg-white dark:bg-[#111A2E] text-[#475569] dark:text-[#94A3B8] hover:border-[#1E40AF] hover:text-[#1E40AF]'
              }`}
            >
              {toPersianDigits(pageNumber)}
            </button>
          ) : (
            <span
              key={pageNumber}
              aria-hidden="true"
              className={`${buttonSize} inline-flex items-center justify-center text-[#94A3B8] select-none`}
            >
              …
            </span>
          )
        )}

        <button
          type="button"
          onClick={() => handleChange(page + 1)}
          disabled={page >= totalPages}
          aria-label={t('common.next_page')}
          className={`${navSize} inline-flex items-center justify-center rounded-md border border-[#E2E8F0] dark:border-[#1E293B] bg-white dark:bg-[#111A2E] text-[#475569] dark:text-[#94A3B8] transition-colors hover:border-[#1E40AF] hover:text-[#1E40AF] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF]`}
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export interface LoadMoreButtonProps {
  hasMore: boolean;
  remaining: number;
  onClick: () => void;
  loading?: boolean;
  className?: string;
  /** Label override; defaults to "نمایش {count} مورد بیشتر". */
  label?: string;
}

/**
 * Centered "load more" trigger showing the remaining item count.
 */
export const LoadMoreButton: React.FC<LoadMoreButtonProps> = ({
  hasMore,
  remaining,
  onClick,
  loading = false,
  className = '',
  label,
}) => {
  if (!hasMore) return null;
  return (
    <div className={`flex justify-center font-sans-ui ${className}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={loading}
        className="inline-flex items-center justify-center min-h-[44px] gap-2 px-5 py-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#1E293B] bg-white dark:bg-[#111A2E] text-xs font-semibold text-[#1E40AF] dark:text-[#38BDF8] transition-colors hover:border-[#1E40AF] hover:bg-[#1E40AF]/5 disabled:opacity-60 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E40AF]"
      >
        <ChevronLeft className="w-4 h-4 -rotate-90" />
        <span>
          {loading
            ? t('common.loading')
            : label ?? t('common.load_more_count', { count: remaining })}
        </span>
      </button>
    </div>
  );
};
