import type { AppError, Ticket, TicketStatus } from '../types/models';

const ALLOWED_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  Open: ['In Progress'],
  'In Progress': ['Resolved'],
  Resolved: [],
};

export function canTransitionStatus(from: TicketStatus, to: TicketStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertCanClaim(ticket: Ticket, agentId: string): AppError | null {
  if (ticket.status === 'Resolved') {
    return {
      code: 'ALREADY_RESOLVED',
      message: 'This ticket is already resolved and cannot be claimed.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (ticket.assignedAgentId && ticket.assignedAgentId !== agentId) {
    return {
      code: 'VERSION_CONFLICT',
      message: 'This ticket has already been claimed by another support agent.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (ticket.assignedAgentId === agentId && ticket.status === 'In Progress') {
    return {
      code: 'INVALID_TRANSITION',
      message: 'You have already claimed this ticket.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (!canTransitionStatus(ticket.status, 'In Progress')) {
    return {
      code: 'INVALID_TRANSITION',
      message: `Cannot move ticket from ${ticket.status} to In Progress.`,
      retryable: false,
      conflictTicket: ticket,
    };
  }
  return null;
}

export function assertCanReply(ticket: Ticket, agentId: string): AppError | null {
  if (ticket.status === 'Resolved') {
    return {
      code: 'ALREADY_RESOLVED',
      message: 'This ticket is already resolved. Replies cannot be added to resolved tickets.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (ticket.assignedAgentId && ticket.assignedAgentId !== agentId) {
    return {
      code: 'VERSION_CONFLICT',
      message: 'Another support agent is currently assigned to this ticket.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  return null;
}

export function assertCanResolve(ticket: Ticket, agentId: string): AppError | null {
  if (ticket.status === 'Resolved') {
    return {
      code: 'ALREADY_RESOLVED',
      message: 'This ticket has already been resolved.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (ticket.status === 'Open') {
    return {
      code: 'INVALID_TRANSITION',
      message: 'Claim this ticket to move it to In Progress before resolving.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (ticket.assignedAgentId && ticket.assignedAgentId !== agentId) {
    return {
      code: 'VERSION_CONFLICT',
      message: 'Only the assigned agent can resolve this ticket. Reload to view latest owner.',
      retryable: false,
      conflictTicket: ticket,
    };
  }
  if (!canTransitionStatus(ticket.status, 'Resolved')) {
    return {
      code: 'INVALID_TRANSITION',
      message: `Cannot resolve a ticket in ${ticket.status} status.`,
      retryable: false,
      conflictTicket: ticket,
    };
  }
  return null;
}
