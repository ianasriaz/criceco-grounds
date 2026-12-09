import { describe, expect, it } from 'vitest';
import {
  BookingStatus,
  DayAvailabilityStatus,
  PaymentPolicyType,
  SlotAvailabilityStatus,
  SlotOverrideType,
} from '@criceco/shared';
import { ValidationDomainError } from '../errors/domain.error';
import { normalizePaymentPolicy } from '../policies/payment-policy.policy';
import {
  computeDaySlots,
  computeMonthAvailability,
  DomainSlotTemplate,
  pktDateTimeToUtc,
  validateSlotTemplates,
} from '../policies/slot-availability.policy';

describe('Slot Availability & Pricing Domain Engine', () => {
  const sampleTemplates: DomainSlotTemplate[] = [
    {
      dayOfWeek: 6, // Saturday
      startTime: '06:00',
      endTime: '09:00',
      pricePkr: 14000,
      label: 'Morning Session',
      isActive: true,
    },
    {
      dayOfWeek: 6,
      startTime: '18:30',
      endTime: '21:30',
      pricePkr: 19500,
      label: 'Floodlight Night',
      isActive: true,
    },
  ];

  it('validates non-overlapping templates and rejects overlapping or reversed ranges', () => {
    expect(() => validateSlotTemplates(sampleTemplates)).not.toThrow();

    expect(() =>
      validateSlotTemplates([
        {
          dayOfWeek: 1,
          startTime: '10:00',
          endTime: '09:00',
          pricePkr: 5000,
          label: 'Reversed',
          isActive: true,
        },
      ]),
    ).toThrow(ValidationDomainError);

    expect(() =>
      validateSlotTemplates([
        {
          dayOfWeek: 1,
          startTime: '06:00',
          endTime: '09:00',
          pricePkr: 10000,
          label: 'Morning',
          isActive: true,
        },
        {
          dayOfWeek: 1,
          startTime: '08:30',
          endTime: '11:30',
          pricePkr: 10000,
          label: 'Overlap',
          isActive: true,
        },
      ]),
    ).toThrow(ValidationDomainError);
  });

  it('applies special holiday pricing, maintenance blocks, active bookings and past-slot status in PKT', () => {
    // 2026-12-12 is a Saturday
    const dateYmd = '2026-12-12';
    const nowBefore = pktDateTimeToUtc('2026-12-11', '12:00');

    const withSpecialAndHold = computeDaySlots({
      dateYmd,
      templates: sampleTemplates,
      overrides: [
        {
          slotDate: dateYmd,
          startTime: '18:30',
          endTime: '21:30',
          overrideType: SlotOverrideType.SPECIAL_PRICE,
          overridePricePkr: 24000,
          reason: 'Weekend Cup Night',
        },
      ],
      activeBookings: [
        {
          slotDate: dateYmd,
          slotStart: pktDateTimeToUtc(dateYmd, '06:00'),
          slotEnd: pktDateTimeToUtc(dateYmd, '09:00'),
          status: BookingStatus.HELD,
        },
      ],
      now: nowBefore,
    });

    expect(withSpecialAndHold).toHaveLength(2);
    expect(withSpecialAndHold[0].status).toBe(SlotAvailabilityStatus.HELD);
    expect(withSpecialAndHold[1].status).toBe(SlotAvailabilityStatus.OPEN);
    expect(withSpecialAndHold[1].pricePkr).toBe(24000);

    // Full-day maintenance blocks all slots
    const maintenanceDay = computeDaySlots({
      dateYmd,
      templates: sampleTemplates,
      overrides: [
        {
          slotDate: dateYmd,
          startTime: '00:00',
          endTime: '23:59',
          overrideType: SlotOverrideType.MAINTENANCE,
          reason: 'Pitch rolling',
        },
      ],
      activeBookings: [],
      now: nowBefore,
    });
    expect(maintenanceDay.every((s) => s.status === SlotAvailabilityStatus.BLOCKED)).toBe(true);

    // Mid-day PKT marks morning slot as PASSED while night slot stays OPEN
    const midDayNow = pktDateTimeToUtc(dateYmd, '12:00');
    const midDay = computeDaySlots({
      dateYmd,
      templates: sampleTemplates,
      overrides: [],
      activeBookings: [],
      now: midDayNow,
    });
    expect(midDay[0].status).toBe(SlotAvailabilityStatus.PASSED);
    expect(midDay[1].status).toBe(SlotAvailabilityStatus.OPEN);
  });

  it('computes month calendar availability (AVAILABLE, PARTIAL, FULL)', () => {
    const now = pktDateTimeToUtc('2026-12-01', '00:00');
    const days = computeMonthAvailability({
      year: 2026,
      month: 12,
      templates: sampleTemplates, // Only Saturdays have templates
      overrides: [],
      activeBookings: [
        {
          slotDate: '2026-12-12',
          slotStart: pktDateTimeToUtc('2026-12-12', '06:00'),
          slotEnd: pktDateTimeToUtc('2026-12-12', '09:00'),
          status: BookingStatus.CONFIRMED,
        },
      ],
      now,
    });

    expect(days['2026-12-05']).toBe(DayAvailabilityStatus.AVAILABLE); // Saturday, 2/2 open
    expect(days['2026-12-12']).toBe(DayAvailabilityStatus.PARTIAL); // Saturday, 1/2 open
    expect(days['2026-12-07']).toBe(DayAvailabilityStatus.FULL); // Monday, 0 templates
  });

  it('normalizes and validates payment policies', () => {
    expect(normalizePaymentPolicy(PaymentPolicyType.FULL_ADVANCE, 30)).toEqual({
      paymentPolicy: PaymentPolicyType.FULL_ADVANCE,
      advancePercent: 100,
    });
    expect(normalizePaymentPolicy(PaymentPolicyType.PAY_AT_GROUND, 50)).toEqual({
      paymentPolicy: PaymentPolicyType.PAY_AT_GROUND,
      advancePercent: 0,
    });
    expect(normalizePaymentPolicy(PaymentPolicyType.PARTIAL_ADVANCE, 30)).toEqual({
      paymentPolicy: PaymentPolicyType.PARTIAL_ADVANCE,
      advancePercent: 30,
    });
    expect(() => normalizePaymentPolicy(PaymentPolicyType.PARTIAL_ADVANCE, 5)).toThrow(
      ValidationDomainError,
    );
  });
});
