import React from 'react';
import { Timer } from 'lucide-react';
import { formatPkr } from '@criceco/shared';

export type SlotVisualState = 'open' | 'selected' | 'held' | 'booked' | 'blocked';

interface CeSlotChipProps {
  timeRange: string;
  label?: string;
  pricePkr: number;
  state: SlotVisualState;
  onClick?: () => void;
}

/**
 * 1:1 mirror of _SlotChip from criceco/lib/features/booking/screens/schedule_screens.dart,
 * upgraded for dynamic owner-defined slot names & per-slot PKR pricing.
 */
export function CeSlotChip({ timeRange, label, pricePkr, state, onClick }: CeSlotChipProps) {
  const enabled = state === 'open' || state === 'selected';
  const styles: Record<SlotVisualState, string> = {
    open: 'bg-[var(--ce-mint)] text-[var(--ce-teal)] border-[var(--ce-mint2)] hover:border-[var(--ce-teal)]',
    selected: 'bg-[var(--ce-teal)] text-white border-[var(--ce-teal)]',
    held: 'bg-[var(--ce-red-soft)] text-[var(--ce-red)] border-[var(--ce-red-border)] cursor-not-allowed',
    booked: 'bg-[var(--ce-history-soft)] text-[var(--ce-muted2)] border-[var(--ce-line)] cursor-not-allowed',
    blocked: 'bg-[var(--ce-history-soft)] text-[var(--ce-muted2)] border-[var(--ce-line)] cursor-not-allowed',
  };

  const stateLabel: Record<SlotVisualState, string> = {
    open: 'Open',
    selected: 'Selected',
    held: 'Held (30m)',
    booked: 'Booked',
    blocked: 'Maintenance',
  };

  return (
    <button
      type="button"
      disabled={!enabled}
      onClick={enabled ? onClick : undefined}
      className={`flex min-h-[54px] cursor-pointer flex-col items-start rounded-[12px] border px-3.5 py-2 text-left transition-colors ${styles[state]}`}
    >
      <div className="flex w-full items-center justify-between gap-3">
        <span className="text-[12.5px] font-bold">{timeRange}</span>
        <span className="text-[10.5px] font-bold uppercase opacity-85">{stateLabel[state]}</span>
      </div>
      <div className="mt-0.5 flex w-full items-center justify-between gap-3 text-[11.5px] opacity-85">
        <span>{label ?? 'Session'}</span>
        <span className="ce-tabular font-bold">{formatPkr(pricePkr)}</span>
      </div>
    </button>
  );
}

/**
 * 1:1 mirror of the 30-min Hold Countdown box from payment_screens.dart.
 */
export function CeHoldCountdown({
  formattedRemaining,
  caption = 'Complete your transfer & upload receipt before time runs out, or the slot is released automatically.',
}: {
  formattedRemaining: string;
  caption?: string;
}) {
  return (
    <div className="ce-countdown-box rounded-[16px] px-4 py-3.5 text-center">
      <div className="inline-flex items-center gap-1.5 text-[12px] font-bold">
        <Timer className="h-3.5 w-3.5" />
        <span>Reservation expires in</span>
      </div>
      <div className="ce-tabular mt-1 font-display text-[30px] font-bold leading-none">{formattedRemaining}</div>
      <p className="mt-1.5 text-[11.5px] leading-snug opacity-90">{caption}</p>
    </div>
  );
}
