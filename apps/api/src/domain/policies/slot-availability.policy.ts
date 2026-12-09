import {
  BookingStatus,
  DayAvailabilityStatus,
  SlotAvailabilityStatus,
  SlotOverrideType,
} from '@criceco/shared';
import { ValidationDomainError } from '../errors/domain.error';

/** Pakistan Standard Time offset (UTC+5, no DST). */
export const PKT_OFFSET_MINUTES = 5 * 60;

export interface DomainSlotTemplate {
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  pricePkr: number;
  label: string;
  isActive: boolean;
}

export interface DomainSlotOverride {
  slotDate: string; // YYYY-MM-DD
  startTime?: string | null; // null = entire day
  endTime?: string | null;
  overrideType: SlotOverrideType;
  overridePricePkr?: number | null;
  reason?: string | null;
}

export interface DomainActiveBookingWindow {
  slotDate: string; // YYYY-MM-DD
  slotStart: Date;
  slotEnd: Date;
  status: BookingStatus;
}

export interface ComputedDaySlot {
  startTime: string;
  endTime: string;
  label: string;
  pricePkr: number;
  status: SlotAvailabilityStatus;
  overrideReason?: string;
}

export function timeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    throw new ValidationDomainError(`Invalid HH:mm time value: "${hhmm}".`);
  }
  return h * 60 + m;
}

export function pktDateTimeToUtc(dateYmd: string, hhmm: string): Date {
  const [y, mo, d] = dateYmd.split('-').map(Number);
  const mins = timeToMinutes(hhmm);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  // PKT is UTC+5, so UTC = PKT - 5h
  return new Date(Date.UTC(y, mo - 1, d, h, m) - PKT_OFFSET_MINUTES * 60_000);
}

export function getDayOfWeekForYmd(dateYmd: string): number {
  const [y, mo, d] = dateYmd.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

export function validateSlotTemplates(templates: readonly DomainSlotTemplate[]): void {
  const byDay = new Map<number, DomainSlotTemplate[]>();

  for (const tpl of templates) {
    if (tpl.dayOfWeek < 0 || tpl.dayOfWeek > 6) {
      throw new ValidationDomainError('dayOfWeek must be between 0 (Sunday) and 6 (Saturday).');
    }
    const startMin = timeToMinutes(tpl.startTime);
    const endMin = timeToMinutes(tpl.endTime);
    if (endMin <= startMin) {
      throw new ValidationDomainError(
        `Slot "${tpl.label}" endTime (${tpl.endTime}) must be after startTime (${tpl.startTime}).`,
      );
    }
    if (!Number.isInteger(tpl.pricePkr) || tpl.pricePkr < 500) {
      throw new ValidationDomainError(`Slot "${tpl.label}" price must be at least PKR 500.`);
    }

    const list = byDay.get(tpl.dayOfWeek) ?? [];
    list.push(tpl);
    byDay.set(tpl.dayOfWeek, list);
  }

  for (const [dow, list] of byDay.entries()) {
    const active = list
      .filter((s) => s.isActive)
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
    for (let i = 1; i < active.length; i++) {
      const prev = active[i - 1];
      const curr = active[i];
      if (timeToMinutes(curr.startTime) < timeToMinutes(prev.endTime)) {
        throw new ValidationDomainError(
          `Overlapping slots on day ${dow}: "${prev.label}" (${prev.startTime}-${prev.endTime}) overlaps "${curr.label}" (${curr.startTime}-${curr.endTime}).`,
        );
      }
    }
  }
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function computeDaySlots(params: {
  dateYmd: string;
  templates: readonly DomainSlotTemplate[];
  overrides: readonly DomainSlotOverride[];
  activeBookings: readonly DomainActiveBookingWindow[];
  now?: Date;
}): ComputedDaySlot[] {
  const now = params.now ?? new Date();
  const dow = getDayOfWeekForYmd(params.dateYmd);

  const dayTemplates = params.templates
    .filter((t) => t.isActive && t.dayOfWeek === dow)
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

  const dayOverrides = params.overrides.filter((o) => o.slotDate === params.dateYmd);

  return dayTemplates.map((tpl) => {
    const startMin = timeToMinutes(tpl.startTime);
    const endMin = timeToMinutes(tpl.endTime);
    const slotStartUtc = pktDateTimeToUtc(params.dateYmd, tpl.startTime);
    const slotEndUtc = pktDateTimeToUtc(params.dateYmd, tpl.endTime);

    let pricePkr = tpl.pricePkr;
    let status: SlotAvailabilityStatus = SlotAvailabilityStatus.OPEN;
    let overrideReason: string | undefined;

    // 1. Apply matching date overrides (full-day or overlapping time window)
    for (const ov of dayOverrides) {
      const applies =
        !ov.startTime ||
        !ov.endTime ||
        rangesOverlap(startMin, endMin, timeToMinutes(ov.startTime), timeToMinutes(ov.endTime));
      if (!applies) continue;

      if (
        ov.overrideType === SlotOverrideType.BLOCKED ||
        ov.overrideType === SlotOverrideType.MAINTENANCE
      ) {
        status = SlotAvailabilityStatus.BLOCKED;
        overrideReason = ov.reason ?? (ov.overrideType === SlotOverrideType.MAINTENANCE ? 'Ground maintenance' : 'Blocked by owner');
      } else if (
        ov.overrideType === SlotOverrideType.SPECIAL_PRICE &&
        ov.overridePricePkr &&
        ov.overridePricePkr > 0
      ) {
        pricePkr = ov.overridePricePkr;
        overrideReason = ov.reason ?? undefined;
      }
    }

    // 2. Check active bookings (takes precedence over OPEN)
    if (status === SlotAvailabilityStatus.OPEN) {
      const overlappingBooking = params.activeBookings.find(
        (b) =>
          (b.status === BookingStatus.HELD ||
            b.status === BookingStatus.PENDING_OWNER_APPROVAL ||
            b.status === BookingStatus.CONFIRMED) &&
          b.slotStart.getTime() < slotEndUtc.getTime() &&
          slotStartUtc.getTime() < b.slotEnd.getTime(),
      );

      if (overlappingBooking) {
        status =
          overlappingBooking.status === BookingStatus.HELD
            ? SlotAvailabilityStatus.HELD
            : SlotAvailabilityStatus.BOOKED;
      }
    }

    // 3. Past slot check
    if (status === SlotAvailabilityStatus.OPEN && slotStartUtc.getTime() <= now.getTime()) {
      status = SlotAvailabilityStatus.PASSED;
    }

    return {
      startTime: tpl.startTime,
      endTime: tpl.endTime,
      label: tpl.label,
      pricePkr,
      status,
      ...(overrideReason ? { overrideReason } : {}),
    };
  });
}

export function computeMonthAvailability(params: {
  year: number;
  month: number; // 1..12
  templates: readonly DomainSlotTemplate[];
  overrides: readonly DomainSlotOverride[];
  activeBookings: readonly DomainActiveBookingWindow[];
  now?: Date;
}): Record<string, DayAvailabilityStatus> {
  const daysInMonth = new Date(Date.UTC(params.year, params.month, 0)).getUTCDate();
  const result: Record<string, DayAvailabilityStatus> = {};

  for (let day = 1; day <= daysInMonth; day++) {
    const dateYmd = `${params.year}-${String(params.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const slots = computeDaySlots({
      dateYmd,
      templates: params.templates,
      overrides: params.overrides,
      activeBookings: params.activeBookings,
      now: params.now,
    });

    if (slots.length === 0) {
      result[dateYmd] = DayAvailabilityStatus.FULL;
      continue;
    }

    const openCount = slots.filter((s) => s.status === SlotAvailabilityStatus.OPEN).length;
    if (openCount === 0) {
      result[dateYmd] = DayAvailabilityStatus.FULL;
    } else if (openCount === slots.length) {
      result[dateYmd] = DayAvailabilityStatus.AVAILABLE;
    } else {
      result[dateYmd] = DayAvailabilityStatus.PARTIAL;
    }
  }

  return result;
}
