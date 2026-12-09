import React from 'react';
import { Info } from 'lucide-react';

interface CeCardProps extends React.HTMLAttributes<HTMLDivElement> {
  selected?: boolean;
  interactive?: boolean;
}

/**
 * 1:1 mirror of lib/shared/widgets/ce_surfaces.dart (CeCard).
 * Crisp 1px #E0EAE3 border on white, radius 18px, zero drop shadow.
 */
export function CeCard({
  selected = false,
  interactive = false,
  className = '',
  children,
  ...props
}: CeCardProps) {
  return (
    <div
      className={`rounded-[18px] bg-white p-4 transition-colors duration-150 ${
        selected
          ? 'border-[1.5px] border-[var(--ce-teal)] bg-[var(--ce-mint)]/35'
          : 'border border-[var(--ce-line)]'
      } ${interactive ? 'cursor-pointer hover:border-[var(--ce-teal)]/50' : ''} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function CeSectionHeader({
  title,
  action,
  className = '',
}: {
  title: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex items-center justify-between gap-4 ${className}`}>
      <h2 className="font-display text-[16px] font-bold tracking-[-0.01em] text-[var(--ce-ink)]">
        {title}
      </h2>
      {action}
    </div>
  );
}

export function CeIconWell({
  children,
  size = 'md',
  tone = 'mint',
  className = '',
}: {
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'mint' | 'amber' | 'red' | 'blue';
  className?: string;
}) {
  const sizes = {
    sm: 'h-8 w-8 rounded-[9px]',
    md: 'h-10 w-10 rounded-[12px]',
    lg: 'h-11 w-11 rounded-[12px]',
  };
  const tones = {
    mint: 'bg-[var(--ce-mint)] text-[var(--ce-teal)]',
    amber: 'bg-[var(--ce-amber-soft)] text-[var(--ce-amber-ink)]',
    red: 'bg-[var(--ce-red-soft)] text-[var(--ce-red)]',
    blue: 'bg-[var(--ce-blue-soft)] text-[var(--ce-blue)]',
  };
  return (
    <div className={`inline-flex shrink-0 items-center justify-center ${sizes[size]} ${tones[tone]} ${className}`}>
      {children}
    </div>
  );
}

export function CeInfoNote({
  children,
  icon,
  className = '',
}: {
  children: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-[12px] bg-[var(--ce-mint)] px-3.5 py-2.5 text-[12.5px] font-medium leading-relaxed text-[var(--ce-ink2)] ${className}`}
    >
      <span className="mt-0.5 shrink-0 text-[var(--ce-teal)]">{icon ?? <Info className="h-4 w-4" />}</span>
      <div>{children}</div>
    </div>
  );
}

export function CeDashedDivider({ className = '' }: { className?: string }) {
  return <hr className={`border-0 border-t border-dashed border-[var(--ce-line2)] ${className}`} />;
}

export function CeSummaryCard({
  rows,
  total,
  className = '',
}: {
  rows: Array<{ label: string; value: React.ReactNode }>;
  total?: { label: string; value: React.ReactNode };
  className?: string;
}) {
  return (
    <CeCard className={`px-4 py-1 ${className}`}>
      {rows.map((r, i) => {
        const isLast = !total && i === rows.length - 1;
        return (
          <div
            key={r.label}
            className={`flex items-start justify-between gap-4 py-2.5 text-[13px] ${
              isLast ? '' : 'border-b border-[var(--ce-hairline)]'
            }`}
          >
            <span className="font-medium text-[var(--ce-muted)]">{r.label}</span>
            <span className="text-right font-bold text-[var(--ce-ink)]">{r.value}</span>
          </div>
        );
      })}
      {total && (
        <div className="flex items-start justify-between gap-4 py-3 text-[13.5px]">
          <span className="font-bold text-[var(--ce-ink)]">{total.label}</span>
          <span className="ce-tabular text-right font-display font-bold text-[var(--ce-teal)]">{total.value}</span>
        </div>
      )}
    </CeCard>
  );
}
