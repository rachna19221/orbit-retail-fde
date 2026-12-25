import { CheckCircle2, Clock, CircleAlert } from 'lucide-react';
import type { RefundStatus, TicketStatus } from '../../types/models';

export function TicketStatusLabel({ status }: { status: TicketStatus }) {
  if (status === 'Resolved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 whitespace-nowrap shrink-0">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Resolved</span>
      </span>
    );
  }
  if (status === 'In Progress') {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 whitespace-nowrap shrink-0">
        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>In Progress</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 whitespace-nowrap shrink-0">
      <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Open</span>
    </span>
  );
}

export function RefundStatusLabel({ status }: { status: RefundStatus | null }) {
  if (!status) {
    return <span className="text-sm text-slate-500">Not Applicable</span>;
  }
  const colorMap: Record<RefundStatus, string> = {
    Completed: 'text-emerald-700',
    Processing: 'text-blue-700',
    'Not Initiated': 'text-amber-700',
    Rejected: 'text-red-700',
  };
  return <span className={`text-sm font-semibold whitespace-nowrap ${colorMap[status]}`}>{status}</span>;
}
