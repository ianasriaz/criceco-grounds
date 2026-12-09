'use client';

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type CeDayStyle = 'normal' | 'available' | 'partial' | 'full' | 'unavailable';

interface CeMonthCalendarProps {
  visibleMonth: Date;
  selectedDate?: Date | null;
  today?: Date;
  onMonthChange: (nextMonth: Date) => void;
  onSelectDate: (date: Date) => void;
  styleOf?: (date: Date) => CeDayStyle;
  isEnabled?: (date: Date) => boolean;
}

const DOWS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

function sameDay(a: Date, b?: Date | null): boolean {
  return !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * 1:1 mirror of lib/shared/widgets/ce_calendar.dart (CeMonthCalendar).
 * Mint #E3ECE6 container, Sunday-first grid, Available/Partial/Full/Selected/Past states.
 */
export function CeMonthCalendar({
  visibleMonth,
  selectedDate,
  today = new Date(),
  onMonthChange,
  onSelectDate,
  styleOf,
  isEnabled,
}: CeMonthCalendarProps) {
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = firstOfMonth.getDay();

  const monthLabel = firstOfMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  return (
    <div className="rounded-[16px] bg-[var(--ce-mint)] p-3.5">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => onMonthChange(new Date(year, month - 1, 1))}
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] text-[var(--ce-teal)] hover:bg-white/60"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="font-display text-[14.5px] font-bold text-[var(--ce-ink)]">{monthLabel}</span>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => onMonthChange(new Date(year, month + 1, 1))}
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] text-[var(--ce-teal)] hover:bg-white/60"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1">
        {DOWS.map((d) => (
          <div key={d} className="py-1 text-center text-[10.5px] font-bold text-[var(--ce-muted)]">
            {d}
          </div>
        ))}

        {Array.from({ length: leadingBlanks }).map((_, i) => (
          <div key={`blank-${i}`} />
        ))}

        {Array.from({ length: daysInMonth }, (_, idx) => {
          const dayNum = idx + 1;
          const date = new Date(year, month, dayNum);
          const selected = sameDay(date, selectedDate);
          const isToday = sameDay(date, today);
          const enabled = isEnabled ? isEnabled(date) : true;
          const style: CeDayStyle = styleOf ? styleOf(date) : 'normal';

          let cellClass = 'bg-transparent text-[var(--ce-ink2)] hover:bg-white/60';
          if (selected) {
            cellClass = 'bg-[var(--ce-teal)] text-white';
          } else if (!enabled) {
            cellClass = 'bg-transparent text-[var(--ce-muted2)] line-through cursor-not-allowed';
          } else if (style === 'available') {
            cellClass = 'bg-[var(--ce-mint2)] text-[var(--ce-teal)] hover:brightness-95';
          } else if (style === 'partial') {
            cellClass = 'bg-[#f7e3bb] text-[var(--ce-amber)] hover:brightness-95';
          } else if (style === 'full' || style === 'unavailable') {
            cellClass = 'bg-[#f7dcd7] text-[var(--ce-red)]';
          }

          return (
            <button
              key={dayNum}
              type="button"
              disabled={!enabled}
              onClick={() => enabled && onSelectDate(date)}
              className={`ce-tabular flex h-9 cursor-pointer items-center justify-center rounded-[10px] text-[12px] font-semibold transition-colors ${cellClass} ${
                isToday && !selected ? 'ring-2 ring-[var(--ce-ink)] font-bold' : ''
              }`}
            >
              {dayNum}
            </button>
          );
        })}
      </div>
    </div>
  );
}
