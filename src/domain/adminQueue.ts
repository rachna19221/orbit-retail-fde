import { STATUS_PRIORITY_ORDER } from '../config/constants.ts';
import type { AiPriority, ClassificationStatus } from './aiClassification.ts';
import type { Ticket, TicketCategory, TicketStatus } from '../types/models.ts';

export interface QueueClassificationSummary {
  ticketId: string;
  aiCategory: TicketCategory | null;
  aiPriority: AiPriority | null;
  effectivePriority: AiPriority | null;
  adminOverrideCategory: TicketCategory | null;
  adminOverridePriority: AiPriority | null;
  classificationStatus: ClassificationStatus;
  reviewRequired: boolean;
  priorityReasonCode: string | null;
  updatedAt: string;
}

export type QueuePriorityFilter = 'All' | AiPriority | 'Pending';
export type QueueClassificationStatusFilter = 'All' | ClassificationStatus | 'Unclassified';
export type QueueReviewFilter = 'All' | 'required' | 'not_required';
export type QueueSortOption = 'priority' | 'newest' | 'oldest' | 'updated' | 'status';

export const PRIORITY_SORT_RANK: Record<AiPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

export function getQueuePriorityRank(summary?: QueueClassificationSummary | null): number {
  const effective = summary?.adminOverridePriority ?? summary?.effectivePriority ?? summary?.aiPriority ?? null;
  if (!effective) return 4; // Pending / unclassified after P0-P3
  return PRIORITY_SORT_RANK[effective] ?? 4;
}

export function isQueueTicketPendingOrUnclassified(
  summary?: QueueClassificationSummary | null
): boolean {
  if (!summary) return true;
  if (summary.classificationStatus === 'pending' || summary.classificationStatus === 'failed') {
    return true;
  }
  const effective = summary.adminOverridePriority ?? summary.effectivePriority ?? summary.aiPriority;
  return !effective;
}

export interface QueueFilterParams {
  searchQuery: string;
  categoryFilter: TicketCategory | 'All';
  statusFilter: TicketStatus | 'All';
  priorityFilter: QueuePriorityFilter;
  classificationStatusFilter: QueueClassificationStatusFilter;
  reviewFilter: QueueReviewFilter;
}

export function filterAdminQueueTickets(
  tickets: readonly Ticket[],
  classificationMap: ReadonlyMap<string, QueueClassificationSummary>,
  filters: QueueFilterParams
): Ticket[] {
  const q = filters.searchQuery.trim().toLowerCase();

  return tickets.filter((ticket) => {
    const summary = classificationMap.get(ticket.id) ?? null;
    const effectivePriority =
      summary?.adminOverridePriority ?? summary?.effectivePriority ?? summary?.aiPriority ?? null;

    if (filters.categoryFilter !== 'All' && ticket.category !== filters.categoryFilter) {
      return false;
    }
    if (filters.statusFilter !== 'All' && ticket.status !== filters.statusFilter) {
      return false;
    }

    if (filters.priorityFilter === 'Pending') {
      if (!isQueueTicketPendingOrUnclassified(summary)) return false;
    } else if (filters.priorityFilter !== 'All') {
      if (effectivePriority !== filters.priorityFilter) return false;
    }

    if (filters.classificationStatusFilter === 'Unclassified') {
      if (summary && summary.classificationStatus !== 'pending') return false;
    } else if (filters.classificationStatusFilter !== 'All') {
      if ((summary?.classificationStatus ?? null) !== filters.classificationStatusFilter) {
        return false;
      }
    }

    if (filters.reviewFilter === 'required' && !summary?.reviewRequired) {
      return false;
    }
    if (filters.reviewFilter === 'not_required' && summary?.reviewRequired) {
      return false;
    }

    if (q) {
      const haystack = [
        ticket.id,
        ticket.customerName,
        ticket.customerEmail,
        ticket.orderId,
        ticket.subject,
        ticket.category,
        effectivePriority ?? 'pending',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function sortAdminQueueTickets(
  tickets: readonly Ticket[],
  classificationMap: ReadonlyMap<string, QueueClassificationSummary>,
  sortBy: QueueSortOption
): Ticket[] {
  const sorted = [...tickets];
  sorted.sort((a, b) => {
    if (sortBy === 'priority') {
      // Unresolved tickets always appear above resolved tickets.
      const aResolved = a.status === 'Resolved' ? 1 : 0;
      const bResolved = b.status === 'Resolved' ? 1 : 0;
      if (aResolved !== bResolved) return aResolved - bResolved;

      // Within unresolved (or resolved), order P0 -> P1 -> P2 -> P3 -> Pending.
      const aRank = getQueuePriorityRank(classificationMap.get(a.id));
      const bRank = getQueuePriorityRank(classificationMap.get(b.id));
      if (aRank !== bRank) return aRank - bRank;

      // Within same priority: oldest unresolved first; newest resolved first.
      if (aResolved === 0) {
        return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      }
      return Date.parse(b.resolvedAt ?? b.updatedAt) - Date.parse(a.resolvedAt ?? a.updatedAt);
    }

    if (sortBy === 'oldest') return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (sortBy === 'updated') return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (sortBy === 'status') {
      const delta = STATUS_PRIORITY_ORDER[a.status] - STATUS_PRIORITY_ORDER[b.status];
      return delta !== 0 ? delta : Date.parse(a.createdAt) - Date.parse(b.createdAt);
    }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
  return sorted;
}
