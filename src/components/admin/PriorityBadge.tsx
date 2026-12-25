import type { AiPriority } from '../../domain/aiClassification';

interface PriorityBadgeProps {
  priority: AiPriority | null | undefined;
  showLabel?: boolean;
  className?: string;
}

const PRIORITY_STYLES: Record<AiPriority, string> = {
  P0: 'border-red-200 bg-red-50 text-red-700',
  P1: 'border-orange-200 bg-orange-50 text-orange-700',
  P2: 'border-blue-200 bg-blue-50 text-blue-700',
  P3: 'border-slate-200 bg-slate-100 text-slate-700',
};

const PRIORITY_SHORT_LABELS: Record<AiPriority, string> = {
  P0: 'Critical',
  P1: 'High',
  P2: 'Medium',
  P3: 'Low',
};

export function PriorityBadge({ priority, showLabel = false, className = '' }: PriorityBadgeProps) {
  if (!priority) {
    return (
      <span
        className={`inline-flex items-center rounded border border-dashed border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 whitespace-nowrap ${className}`}
      >
        Pending
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap ${PRIORITY_STYLES[priority]} ${className}`}
    >
      <span>{priority}</span>
      {showLabel && (
        <span className="font-sans font-medium">{PRIORITY_SHORT_LABELS[priority]}</span>
      )}
    </span>
  );
}
