import {
  ALL_TICKET_CATEGORIES,
  SLA_AT_RISK_RATIO,
  SLA_FIRST_RESPONSE_TARGET_HOURS,
  SLA_RESOLUTION_TARGET_HOURS,
} from '../config/constants';
import type { Agent, Ticket, TicketCategory } from '../types/models';

export interface DashboardMetrics {
  total: number;
  open: number;
  inProgress: number;
  resolved: number;
  unassigned: number;
  medianFirstResponseHours: number | null;
  respondedCount: number;
}

export type SlaState = 'healthy' | 'at_risk' | 'breached' | 'met';

export interface TicketSlaEvaluation {
  state: SlaState;
  ageHours: number;
  reason: string;
}

export interface AgentWorkloadMetric {
  agent: Agent;
  activeCount: number;
  inProgressCount: number;
  resolvedCount: number;
  totalAssigned: number;
  resolutionRatePercent: number | null;
  medianFirstResponseHours: number | null;
  slaBreachedCount: number;
  slaAtRiskCount: number;
}

export interface CategoryTrendMetric {
  category: TicketCategory;
  total: number;
  open: number;
  inProgress: number;
  resolved: number;
  unresolved: number;
  sharePercent: number;
}

export interface AgeingBucket {
  key: 'lt4' | '4to12' | '12to19' | 'gt19';
  label: string;
  count: number;
  percent: number;
}

export interface OwnerAnalytics {
  total: number;
  unresolved: number;
  resolved: number;
  resolutionRatePercent: number | null;
  medianFirstResponseHours: number | null;
  slaBreachedCount: number;
  slaAtRiskCount: number;
  agentWorkloads: AgentWorkloadMetric[];
  categoryTrends: CategoryTrendMetric[];
  ageingBuckets: AgeingBucket[];
  slaAlerts: Array<{ ticket: Ticket; sla: TicketSlaEvaluation }>;
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function calculateDashboardMetrics(tickets: readonly Ticket[]): DashboardMetrics {
  let open = 0;
  let inProgress = 0;
  let resolved = 0;
  let unassigned = 0;
  const responseHours: number[] = [];

  for (const ticket of tickets) {
    if (ticket.status === 'Open') open += 1;
    else if (ticket.status === 'In Progress') inProgress += 1;
    else if (ticket.status === 'Resolved') resolved += 1;

    if (!ticket.assignedAgentId && !ticket.adminOwnerId && ticket.status !== 'Resolved') {
      unassigned += 1;
    }

    if (ticket.firstResponseAt) {
      const createdMs = Date.parse(ticket.createdAt);
      const firstMs = Date.parse(ticket.firstResponseAt);
      if (!Number.isNaN(createdMs) && !Number.isNaN(firstMs) && firstMs >= createdMs) {
        responseHours.push((firstMs - createdMs) / 3_600_000);
      }
    }
  }

  return {
    total: tickets.length,
    open,
    inProgress,
    resolved,
    unassigned,
    medianFirstResponseHours: computeMedian(responseHours),
    respondedCount: responseHours.length,
  };
}

export function evaluateTicketSla(ticket: Ticket, nowMs: number = Date.now()): TicketSlaEvaluation {
  const createdMs = Date.parse(ticket.createdAt);
  const ageHours = Number.isNaN(createdMs) ? 0 : Math.max(0, (nowMs - createdMs) / 3_600_000);

  if (ticket.status === 'Resolved') {
    const resolvedMs = ticket.resolvedAt ? Date.parse(ticket.resolvedAt) : NaN;
    const totalHours = !Number.isNaN(resolvedMs) && resolvedMs >= createdMs
      ? (resolvedMs - createdMs) / 3_600_000
      : ageHours;
    return {
      state: 'met',
      ageHours: totalHours,
      reason: 'Resolved',
    };
  }

  // First Response SLA check (unresolved ticket without first agent response)
  if (!ticket.firstResponseAt) {
    if (ageHours >= SLA_FIRST_RESPONSE_TARGET_HOURS) {
      return {
        state: 'breached',
        ageHours,
        reason: `No first response (${formatDurationHours(ageHours)} vs ${SLA_FIRST_RESPONSE_TARGET_HOURS}h SLA)`,
      };
    }
    if (ageHours >= SLA_FIRST_RESPONSE_TARGET_HOURS * SLA_AT_RISK_RATIO) {
      return {
        state: 'at_risk',
        ageHours,
        reason: `First response due soon (${formatDurationHours(ageHours)} / ${SLA_FIRST_RESPONSE_TARGET_HOURS}h)`,
      };
    }
  }

  // Resolution SLA check (unresolved ticket past resolution target)
  if (ageHours >= SLA_RESOLUTION_TARGET_HOURS) {
    return {
      state: 'breached',
      ageHours,
      reason: `Unresolved past ${SLA_RESOLUTION_TARGET_HOURS}h SLA (${formatDurationHours(ageHours)})`,
    };
  }
  if (ageHours >= SLA_RESOLUTION_TARGET_HOURS * SLA_AT_RISK_RATIO) {
    return {
      state: 'at_risk',
      ageHours,
      reason: `Nearing ${SLA_RESOLUTION_TARGET_HOURS}h resolution SLA (${formatDurationHours(ageHours)})`,
    };
  }

  return {
    state: 'healthy',
    ageHours,
    reason: `Within SLA (${formatDurationHours(ageHours)} open)`,
  };
}

export function calculateOwnerAnalytics(
  tickets: readonly Ticket[],
  agents: readonly Agent[],
  nowMs: number = Date.now()
): OwnerAnalytics {
  const base = calculateDashboardMetrics(tickets);
  const unresolvedTickets = tickets.filter((t) => t.status !== 'Resolved');

  const slaMap = new Map<string, TicketSlaEvaluation>();
  let slaBreachedCount = 0;
  let slaAtRiskCount = 0;
  const slaAlerts: Array<{ ticket: Ticket; sla: TicketSlaEvaluation }> = [];

  for (const ticket of tickets) {
    const sla = evaluateTicketSla(ticket, nowMs);
    slaMap.set(ticket.id, sla);
    if (sla.state === 'breached') {
      slaBreachedCount += 1;
      slaAlerts.push({ ticket, sla });
    } else if (sla.state === 'at_risk') {
      slaAtRiskCount += 1;
      slaAlerts.push({ ticket, sla });
    }
  }

  slaAlerts.sort((a, b) => {
    if (a.sla.state !== b.sla.state) {
      return a.sla.state === 'breached' ? -1 : 1;
    }
    return b.sla.ageHours - a.sla.ageHours;
  });

  // Individual agent workloads & performance
  const agentWorkloads: AgentWorkloadMetric[] = agents.map((agent) => {
    const owned = tickets.filter((t) => t.assignedAgentId === agent.id);
    const inProgressCount = owned.filter((t) => t.status === 'In Progress').length;
    const resolvedCount = owned.filter((t) => t.status === 'Resolved').length;
    const activeCount = owned.filter((t) => t.status !== 'Resolved').length;
    const frtValues: number[] = [];
    let breached = 0;
    let atRisk = 0;

    for (const t of owned) {
      if (t.firstResponseAt) {
        const cMs = Date.parse(t.createdAt);
        const fMs = Date.parse(t.firstResponseAt);
        if (!Number.isNaN(cMs) && !Number.isNaN(fMs) && fMs >= cMs) {
          frtValues.push((fMs - cMs) / 3_600_000);
        }
      }
      const sla = slaMap.get(t.id);
      if (sla?.state === 'breached') breached += 1;
      else if (sla?.state === 'at_risk') atRisk += 1;
    }

    return {
      agent,
      activeCount,
      inProgressCount,
      resolvedCount,
      totalAssigned: owned.length,
      resolutionRatePercent: owned.length > 0 ? Math.round((resolvedCount / owned.length) * 100) : null,
      medianFirstResponseHours: computeMedian(frtValues),
      slaBreachedCount: breached,
      slaAtRiskCount: atRisk,
    };
  });

  agentWorkloads.sort((a, b) => {
    if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
    if (b.slaBreachedCount !== a.slaBreachedCount) return b.slaBreachedCount - a.slaBreachedCount;
    return b.resolvedCount - a.resolvedCount;
  });

  // Category trends across all 9 categories
  const categoryTrends: CategoryTrendMetric[] = ALL_TICKET_CATEGORIES.map((category) => {
    const group = tickets.filter((t) => t.category === category);
    const open = group.filter((t) => t.status === 'Open').length;
    const inProgress = group.filter((t) => t.status === 'In Progress').length;
    const resolved = group.filter((t) => t.status === 'Resolved').length;
    const unresolved = open + inProgress;
    return {
      category,
      total: group.length,
      open,
      inProgress,
      resolved,
      unresolved,
      sharePercent: tickets.length > 0 ? Math.round((group.length / tickets.length) * 100) : 0,
    };
  }).sort((a, b) => b.total - a.total);

  // Ageing buckets for unresolved tickets
  let lt4 = 0;
  let b4to12 = 0;
  let b12to19 = 0;
  let gt19 = 0;

  for (const ticket of unresolvedTickets) {
    const hours = slaMap.get(ticket.id)?.ageHours ?? 0;
    if (hours < 4) lt4 += 1;
    else if (hours < 12) b4to12 += 1;
    else if (hours < 19) b12to19 += 1;
    else gt19 += 1;
  }

  const denom = unresolvedTickets.length || 1;
  const ageingBuckets: AgeingBucket[] = [
    { key: 'lt4', label: 'Under 4 hours', count: lt4, percent: Math.round((lt4 / denom) * 100) },
    { key: '4to12', label: '4 to 12 hours', count: b4to12, percent: Math.round((b4to12 / denom) * 100) },
    { key: '12to19', label: '12 to 19 hours', count: b12to19, percent: Math.round((b12to19 / denom) * 100) },
    { key: 'gt19', label: 'Over 19h baseline', count: gt19, percent: Math.round((gt19 / denom) * 100) },
  ];

  return {
    total: base.total,
    unresolved: unresolvedTickets.length,
    resolved: base.resolved,
    resolutionRatePercent: base.total > 0 ? Math.round((base.resolved / base.total) * 100) : null,
    medianFirstResponseHours: base.medianFirstResponseHours,
    slaBreachedCount,
    slaAtRiskCount,
    agentWorkloads,
    categoryTrends,
    ageingBuckets,
    slaAlerts,
  };
}

export function formatDurationHours(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) {
    const mins = Math.max(1, Math.round(hours * 60));
    return `${mins}m`;
  }
  return `${hours.toFixed(1)}h`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function formatCurrency(amount: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatRelativeAge(iso: string, nowMs: number = Date.now()): string {
  const diffMs = Math.max(0, nowMs - Date.parse(iso));
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatElapsedWaitingTime(
  createdAtIso: string,
  endIso?: string | null,
  nowMs: number = Date.now()
): string {
  const startMs = Date.parse(createdAtIso);
  if (Number.isNaN(startMs)) return '—';
  const targetMs = endIso ? Date.parse(endIso) : nowMs;
  const resolvedEndMs = Number.isNaN(targetMs) ? nowMs : targetMs;
  const diffMs = Math.max(0, resolvedEndMs - startMs);
  const totalMins = Math.floor(diffMs / 60_000);
  if (totalMins < 1) return '<1m';
  if (totalMins < 60) return `${totalMins}m`;
  const totalHours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (totalHours < 24) {
    return remMins > 0 ? `${totalHours}h ${remMins}m` : `${totalHours}h`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

