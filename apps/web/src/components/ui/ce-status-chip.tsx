import React from 'react';

export type CeTone = 'green' | 'amber' | 'red' | 'blue' | 'neutral';

interface CeStatusChipProps {
  label: string;
  tone?: CeTone;
  icon?: React.ReactNode;
  className?: string;
}

/**
 * 1:1 mirror of lib/shared/widgets/ce_indicators.dart (CeStatusChip).
 * Uppercase Manrope 10.5px Bold, 0.3px tracking, 8px radius.
 */
export function CeStatusChip({ label, tone = 'green', icon, className = '' }: CeStatusChipProps) {
  const styles: Record<CeTone, string> = {
    green: 'bg-[var(--ce-mint)] text-[var(--ce-teal)]',
    amber: 'bg-[var(--ce-amber-soft)] text-[var(--ce-amber-ink)]',
    red: 'bg-[var(--ce-red-soft)] text-[var(--ce-red)]',
    blue: 'bg-[var(--ce-blue-soft)] text-[var(--ce-blue)]',
    neutral: 'bg-[var(--ce-history-soft)] text-[var(--ce-muted)]',
  };

  return (
    <span
      className={`inline-flex min-h-[22px] items-center gap-1 rounded-[8px] px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.03em] ${styles[tone]} ${className}`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
}
